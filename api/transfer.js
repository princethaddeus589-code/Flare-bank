import { db, FV, authed, checkPin, round } from "./_lib.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const uid = await authed(req);
    const { accountNumber, amount, note, pin } = req.body || {};
    const amt = round(Number(amount));
    if (!(amt > 0 && amt <= 5000000)) throw new Error("Enter a valid amount");
    await checkPin(uid, pin);
    const acc = await db.doc(`accounts/${String(accountNumber).trim().replace(/\D/g, "")}`).get();
    if (!acc.exists) throw new Error("Account number not found");
    const toUid = acc.data().uid;
    if (toUid === uid) throw new Error("You can't send money to yourself");
    await db.runTransaction(async (t) => {
      const fromRef = db.doc(`users/${uid}`), toRef = db.doc(`users/${toUid}`);
      const [from, to] = await Promise.all([t.get(fromRef), t.get(toRef)]);
      if (from.data().balance < amt) throw new Error("Insufficient balance");
      t.update(fromRef, { balance: round(from.data().balance - amt) });
      t.update(toRef, { balance: round(to.data().balance + amt) });
      t.set(db.collection("transactions").doc(), { type: "flare", fromUid: uid, toUid,
        fromName: from.data().name, toName: to.data().name, amount: amt, note: String(note || "").slice(0, 80),
        status: "success", parties: [uid, toUid], createdAt: FV.serverTimestamp() });
    });
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
}
