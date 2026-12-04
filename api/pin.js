import { db, authed, savePin } from "./_lib.js";
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const uid = await authed(req);
    if ((await db.doc(`secrets/${uid}`).get()).exists) throw new Error("PIN already set");
    await savePin(uid, req.body?.pin);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
}
