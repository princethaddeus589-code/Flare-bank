import { authed, creditFund } from "./_lib.js";
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try { await creditFund(String(req.body?.reference), await authed(req)); res.json({ ok: true }); }
  catch (e) { res.status(400).json({ error: e.message }); }
}
