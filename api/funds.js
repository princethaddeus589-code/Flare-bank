import { db, authed, userEmail, fw, round } from "./_lib.js";
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const uid = await authed(req);
    const amt = round(Number(req.body?.amount));
    if (!(amt >= 100 && amt <= 500000)) throw new Error("Amount must be between ₦100 and ₦500,000");
    const ref = `fund_${uid.slice(0, 8)}_${Date.now()}`.toLowerCase();
    await db.doc(`fundings/${ref}`).set({ uid, amount: amt });
    const d = await fw("/payments", "POST", {
      tx_ref: ref, amount: amt, currency: "NGN", redirect_url: `https://${req.headers.host}/`,
      customer: { email: await userEmail(uid) }, customizations: { title: "Flare Bank" },
    });
    res.json({ url: d.link });
  } catch (e) { res.status(400).json({ error: e.message }); }
}
