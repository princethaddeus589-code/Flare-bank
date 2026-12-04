import { authed, fw } from "./_lib.js";
export default async function handler(req, res) {
  try {
    await authed(req);
    const { accountNumber, bankCode } = req.query;
    if (!/^\d{10}$/.test(accountNumber || "")) throw new Error("Invalid account number");
    const d = await fw("/accounts/resolve", "POST", { account_number: accountNumber, account_bank: bankCode });
    res.json({ name: d.account_name });
  } catch (e) { res.status(400).json({ error: e.message }); }
}
