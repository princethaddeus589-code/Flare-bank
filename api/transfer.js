import admin from "firebase-admin";

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)),
  });
}
const db = admin.firestore();

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const token = (req.headers.authorization || "").replace("Bearer ", "");
    const { uid } = await admin.auth().verifyIdToken(token);
    const { accountNumber, amount, note } = req.body || {};
    const amt = Math.round(Number(amount) * 100) / 100;
    if (!(amt > 0)) throw new Error("Enter a valid amount");

    const acc = await db.doc(`accounts/${String(accountNumber).trim()}`).get();
    if (!acc.exists) throw new Error("Account number not found");
    const toUid = acc.data().uid;
    if (toUid === uid) throw new Error("You can't send money to yourself");

    await db.runTransaction(async (t) => {
      const fromRef = db.doc(`users/${uid}`);
      const toRef = db.doc(`users/${toUid}`);
      const [from, to] = await Promise.all([t.get(fromRef), t.get(toRef)]);
      if (from.data().balance < amt) throw new Error("Insufficient balance");
      t.update(fromRef, { balance: Math.round((from.data().balance - amt) * 100) / 100 });
      t.update(toRef, { balance: Math.round((to.data().balance + amt) * 100) / 100 });
      t.set(db.collection("transactions").doc(), {
        fromUid: uid, toUid,
        fromName: from.data().name, toName: to.data().name,
        amount: amt, note: String(note || "").slice(0, 80),
        parties: [uid, toUid],
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    });
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
}
