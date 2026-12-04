import { authed, fw } from "./_lib.js";
export default async function handler(req, res) {
  try {
    await authed(req);
    const list = await fw("/banks/NG");
    res.json({ banks: list.map((b) => ({ name: b.name, code: b.code })).sort((a, b) => a.name.localeCompare(b.name)) });
  } catch (e) { res.status(400).json({ error: e.message }); }
}
