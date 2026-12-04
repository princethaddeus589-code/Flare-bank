import { db, authed, fw, idHash } from "./_lib.js";

const BASE = process.env.DOJAH_ENV === "production" ? "https://api.dojah.io" : "https://sandbox.dojah.io";

async function dojahVerify(idType, idNumber, selfie) {
  const key = idType === "BVN" ? "bvn" : "nin";
  const r = await fetch(`${BASE}/api/v1/kyc/${key}/verify`, {
    method: "POST",
    headers: { Authorization: process.env.DOJAH_SECRET_KEY, AppId: process.env.DOJAH_APP_ID, "Content-Type": "application/json" },
    body: JSON.stringify({ [key]: idNumber, selfie_image: selfie }),
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 402) throw new Error("Verification is temporarily unavailable. Please try again later.");
  if (r.status === 429) throw new Error("Too many requests. Wait a minute and try again.");
  if (!r.ok || !j.entity) throw new Error(`We couldn't verify this ${idType}. Check the number and take a clearer selfie.`);
  return j.entity;
}

const words = (s) => String(s || "").toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/).filter((w) => w.length > 2);

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const uid = await authed(req);
    const { idType, idNumber, phone, selfie } = req.body || {};
    if (!["BVN", "NIN"].includes(idType)) throw new Error("Unsupported ID type");
    if (!/^\d{11}$/.test(String(idNumber))) throw new Error(`${idType} must be 11 digits`);
    if (idType === "BVN" && !/^0\d{10}$/.test(String(phone))) throw new Error("Enter a valid 11-digit phone number");
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(selfie || ""));
    if (!m || m[1].length > 2000000) throw new Error("Take a clear selfie and try again");

    const uRef = db.doc(`users/${uid}`);
    const user = (await uRef.get()).data();
    if (user.kyc?.[idType.toLowerCase()]) throw new Error(`${idType} is already verified`);

    // Limit attempts: each check costs money and could be abused to probe other people's IDs.
    const day = new Date().toISOString().slice(0, 10);
    const aRef = db.doc(`kycAttempts/${uid}`);
    const a = (await aRef.get()).data() || {};
    const count = a.day === day ? a.count : 0;
    if (count >= 6) throw new Error("Too many attempts today. Please try again tomorrow.");
    await aRef.set({ day, count: count + 1 });

    // One BVN/NIN can only belong to one account. Only a keyed hash is stored, never the number.
    const hash = idHash(idType, idNumber);
    const owner = await db.doc(`kycIds/${hash}`).get();
    if (owner.exists && owner.data().uid !== uid) throw new Error(`This ${idType} is already linked to another Flare Bank account.`);

    const e = await dojahVerify(idType, String(idNumber), m[1]);
    if (e.selfie_verification?.match !== true) throw new Error("Your selfie did not match the photo on record. Try again in good light.");

    // The name on the ID must share a name with the name on this Flare account.
    const idNames = words([e.first_name, e.middle_name, e.last_name].join(" "));
    if (idNames.length && !words(user.name).some((w) => idNames.includes(w)))
      throw new Error(`The name on this ${idType} doesn't match the name on your Flare Bank account.`);

    const batch = db.batch();
    const update = { [`kyc.${idType.toLowerCase()}`]: true, verifiedName: [e.first_name, e.last_name].filter(Boolean).join(" "), kycNote: "" };

    if (idType === "BVN") {
      const first = e.first_name || user.name.split(" ")[0];
      const last = e.last_name || user.name.split(" ").slice(1).join(" ") || first;
      const txRef = `va_${uid.slice(0, 10)}_${Date.now()}`;
      const v = await fw("/virtual-account-numbers", "POST", {
        email: user.email, is_permanent: true, bvn: String(idNumber), tx_ref: txRef,
        phonenumber: phone, firstname: first, lastname: last, narration: `${first} ${last}`,
      });
      batch.set(db.doc(`vaccounts/${txRef}`), { uid });
      batch.set(db.doc(`accounts/${v.account_number}`), { uid });
      update.vaNumber = v.account_number;
      update.vaBank = v.bank_name;
    }
    batch.set(db.doc(`kycIds/${hash}`), { uid });
    batch.update(uRef, update);
    await batch.commit();
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
}
