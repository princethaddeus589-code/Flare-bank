import crypto from "crypto";
import { db, FV, authed, fw, checkPin, round, assertKyc } from "./_lib.js";
await assertKyc(uid, amt);
const FEE = Number(process.env.WITHDRAW_FEE || 50);

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const uid = await authed(req);
    const { bankCode, accountNumber, amount, pin } = req.body || {};
    const amt = round(Number(amount));
    if (!(amt >= 100 && amt <= 500000)) throw new Error("Amount must be between ₦100 and ₦500,000");
    if (!/^\d{10}$/.test(String(accountNumber)) || !bankCode) throw new Error("Choose a bank and enter a 10-digit account number");
    await checkPin(uid, pin);
    const acct = await fw("/accounts/resolve", "POST", { account_number: accountNumber, account_bank: bankCode });
    const ref = "wd_" + crypto.randomUUID();
    const uRef = db.doc(`users/${uid}`), txRef = db.doc(`transactions/${ref}`);

    await db.runTransaction(async (t) => {
      const u = await t.get(uRef);
      if (u.data().balance < amt + FEE) throw new Error(`Insufficient balance (fee ₦${FEE})`);
      t.update(uRef, { balance: round(u.data().balance - amt - FEE) });
      t.set(txRef, { type: "bank", fromUid: uid, toUid: null, fromName: u.data().name, toName: acct.account_name,
        amount: amt, fee: FEE, note: `Bank transfer ${accountNumber}`, status: "pending", parties: [uid], createdAt: FV.serverTimestamp() });
    });
    try {
      await fw("/transfers", "POST", { account_bank: bankCode, account_number: accountNumber, amount: amt, currency: "NGN",
        narration: "Flare Bank transfer", reference: ref, callback_url: `https://${req.headers.host}/api/webhook` });
    } catch (e) {
      if (e.provider) { // provider clearly refused: refund now
        await db.runTransaction(async (t) => {
          const u = await t.get(uRef);
          t.update(uRef, { balance: round(u.data().balance + amt + FEE) });
          t.update(txRef, { status: "failed" });
        });
      }
      throw e;
    }
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
}
