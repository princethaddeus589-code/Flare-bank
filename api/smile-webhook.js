import crypto from "crypto";
import { db, fw, idHash } from "./_lib.js";

// Smile ID signs every webhook: HMAC-SHA256(apiKey, timestamp + partnerId + "sid_request"), base64.
function signatureOk(req) {
  const ts = String(req.headers["response-timestamp"] || "");
  const sig = String(req.headers["response-signature"] || "");
  const expected = crypto.createHmac("sha256", process.env.SMILE_API_KEY)
    .update(ts + process.env.SMILE_PARTNER_ID + "sid_request").digest("base64");
  const a = Buffer.from(sig), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  if (!signatureOk(req)) return res.status(401).end();
  try {
    const d = req.body || {};
    const ref = d.partner_params?.ref;
    const sRef = ref ? db.doc(`kycSessions/${ref}`) : null;
    const s = sRef ? await sRef.get() : null;
    if (!s?.exists || s.data().status === "done") return res.status(200).json({ ok: true });
    const { uid, idType, phone } = s.data();
    const uRef = db.doc(`users/${uid}`);

    if (d.status !== "clear") {
      const why = d.reason ? `: ${String(d.reason).replace(/_/g, " ").toLowerCase()}` : "";
      await uRef.update({ kycNote: `${idType} check ${d.status}${why}. Please try again.` });
      await sRef.update({ status: d.status });
      return res.status(200).json({ ok: true });
    }

    const f = d.id_fields || {};
    const number = String(f.id_number || "");
    if (!number) throw new Error("No ID number in result");

    // One BVN/NIN can only belong to one account. Only a keyed hash is stored, never the number.
    const idRef = db.doc(`kycIds/${idHash(idType, number)}`);
    const owner = await idRef.get();
    if (owner.exists && owner.data().uid !== uid) {
      await uRef.update({ kycNote: `This ${idType} is already linked to another Flare Bank account.` });
      await sRef.update({ status: "duplicate" });
      return res.status(200).json({ ok: true });
    }

    const name = f.full_name || [f.first_name, f.last_name].filter(Boolean).join(" ");
    const batch = db.batch();
    const update = { [`kyc.${idType.toLowerCase()}`]: true, kycNote: "", verifiedName: name };

    if (idType === "BVN") {
      const user = (await uRef.get()).data();
      const first = f.first_name || name.split(" ")[0] || "Customer";
      const last = f.last_name || name.split(" ").slice(1).join(" ") || first;
      const txRef = `va_${uid.slice(0, 10)}_${Date.now()}`;
      try {
        const v = await fw("/virtual-account-numbers", "POST", {
          email: user.email, is_permanent: true, bvn: number, tx_ref: txRef,
          phonenumber: phone, firstname: first, lastname: last, narration: `${first} ${last}`,
        });
        batch.set(db.doc(`vaccounts/${txRef}`), { uid });
        batch.set(db.doc(`accounts/${v.account_number}`), { uid });
        update.vaNumber = v.account_number;
        update.vaBank = v.bank_name;
      } catch (e) {
        await uRef.update({ kycNote: `Your BVN was verified, but we couldn't open your account number (${e.message}). Please try again.` });
        await sRef.update({ status: "account_failed" });
        return res.status(200).json({ ok: true });
      }
    }
    batch.set(idRef, { uid });
    batch.update(uRef, update);
    batch.update(sRef, { status: "done" });
    await batch.commit();
    res.status(200).json({ ok: true });
  } catch (e) { console.error(e.message); res.status(500).json({ error: "retry" }); }
}
