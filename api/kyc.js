import { db, authed, userEmail, fw } from "./_lib.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const uid = await authed(req);
    const { firstname, lastname, phone, bvn } = req.body || {};
    if (!/^\d{11}$/.test(String(bvn))) throw new Error("BVN must be 11 digits");
    if (!/^0\d{10}$/.test(String(phone))) throw new Error("Enter a valid 11-digit phone number");
    if (String(firstname || "").trim().length < 2 || String(lastname || "").trim().length < 2)
      throw new Error("Enter your first and last name as on your BVN");

    const uRef = db.doc(`users/${uid}`);
    if ((await uRef.get()).data()?.vaNumber) throw new Error("Account number already created");

    const txRef = `va_${uid}`;
    const d = await fw("/virtual-account-numbers", "POST", {
      email: await userEmail(uid), is_permanent: true, bvn: String(bvn), tx_ref: txRef,
      phonenumber: phone, firstname: firstname.trim(), lastname: lastname.trim(),
      narration: `${firstname.trim()} ${lastname.trim()}`,
    });

    const batch = db.batch();
    batch.set(db.doc(`vaccounts/${txRef}`), { uid });
    batch.set(db.doc(`accounts/${d.account_number}`), { uid }); // lets Flare-to-Flare transfers use this number too
    batch.update(uRef, { vaNumber: d.account_number, vaBank: d.bank_name, kycLevel: 1, bvnLast4: String(bvn).slice(-4) });
    await batch.commit();
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
}
