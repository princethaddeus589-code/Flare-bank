import admin from "firebase-admin";
import crypto from "crypto";

if (!admin.apps.length) {
  admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
}
export const db = admin.firestore();
export const FV = admin.firestore.FieldValue;
export const round = (n) => Math.round(n * 100) / 100;

export async function authed(req) {
  const t = (req.headers.authorization || "").replace("Bearer ", "");
  return (await admin.auth().verifyIdToken(t)).uid;
}
export async function userEmail(uid) { return (await admin.auth().getUser(uid)).email; }

export async function fw(path, method = "GET", body) {
  const r = await fetch("https://api.flutterwave.com/v3" + path, {
    method,
    headers: { Authorization: `Bearer ${process.env.FLW_SECRET_KEY}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (j.status !== "success") { const e = new Error(j.message || "Payment provider error"); e.provider = true; throw e; }
  return j.data;
}

const hashPin = (pin, salt) => crypto.scryptSync(pin, salt, 32).toString("hex");
export async function savePin(uid, pin) {
  if (!/^\d{4}$/.test(String(pin))) throw new Error("PIN must be 4 digits");
  const salt = crypto.randomBytes(16).toString("hex");
  await db.doc(`secrets/${uid}`).set({ salt, hash: hashPin(String(pin), salt), fails: 0, lockedUntil: 0 });
  await db.doc(`users/${uid}`).update({ hasPin: true });
}
export async function checkPin(uid, pin) {
  const ref = db.doc(`secrets/${uid}`);
  const s = await ref.get();
  if (!s.exists) throw new Error("Set your transaction PIN first");
  const d = s.data();
  if (d.lockedUntil > Date.now()) throw new Error("Too many wrong PINs. Try again in 15 minutes");
  const ok = /^\d{4}$/.test(String(pin)) &&
    crypto.timingSafeEqual(Buffer.from(hashPin(String(pin), d.salt), "hex"), Buffer.from(d.hash, "hex"));
  if (!ok) {
    const fails = (d.fails || 0) + 1;
    await ref.update({ fails, lockedUntil: fails >= 5 ? Date.now() + 15 * 60000 : 0 });
    throw new Error("Wrong PIN");
  }
  if (d.fails) await ref.update({ fails: 0, lockedUntil: 0 });
}

// Credits the wallet only after Flutterwave confirms the payment. Safe to call twice.
export async function creditFund(ref, onlyUid) {
  const f = await db.doc(`fundings/${ref}`).get();
  if (!f.exists) throw new Error("Unknown payment");
  const { uid, amount } = f.data();
  if (onlyUid && uid !== onlyUid) throw new Error("Payment does not belong to this account");
  const v = await fw(`/transactions/verify_by_reference?tx_ref=${encodeURIComponent(ref)}`);
  if (v.status !== "successful" || v.currency !== "NGN" || Number(v.amount) < amount) throw new Error("Payment not successful");
  await db.runTransaction(async (t) => {
    const txRef = db.doc(`transactions/${ref}`);
    if ((await t.get(txRef)).exists) return;
    const uRef = db.doc(`users/${uid}`);
    const u = await t.get(uRef);
    t.update(uRef, { balance: round(u.data().balance + amount) });
    t.set(txRef, { type: "fund", fromUid: null, toUid: uid, fromName: "Wallet funding", toName: u.data().name,
      amount, note: "Card / bank payment", status: "success", parties: [uid], createdAt: FV.serverTimestamp() });
  });
}

// Bank transfer result from a signed Flutterwave webhook. Refunds once if it failed.
export async function settleWithdrawal(ref, status) {
  const s = String(status || "").toUpperCase();
  if (!["SUCCESSFUL", "FAILED"].includes(s)) return;
  const txRef = db.doc(`transactions/${ref}`);
  await db.runTransaction(async (t) => {
    const tx = await t.get(txRef);
    if (!tx.exists || tx.data().status === "failed") return;
    if (s === "FAILED") {
      const uRef = db.doc(`users/${tx.data().fromUid}`);
      const u = await t.get(uRef);
      t.update(uRef, { balance: round(u.data().balance + tx.data().amount + tx.data().fee) });
      t.update(txRef, { status: "failed" });
    } else if (tx.data().status === "pending") t.update(txRef, { status: "success" });
  });
}

// ---------- Bills ----------
export function billState(d, fallback = "pending") {
  const s = String(d?.status || "").toLowerCase();
  if (["failed", "error", "reversed"].includes(s)) return "failed";
  if (["successful", "success", "delivered"].includes(s)) return "success";
  return fallback;
}
export async function applyBill(ref, s, d) {
  const txRef = db.doc(`transactions/${ref}`);
  const tok = d?.extra || d?.recharge_token;
  await db.runTransaction(async (t) => {
    const tx = await t.get(txRef);
    if (!tx.exists) return;
    if (s === "failed" && tx.data().status !== "failed") {
      const uRef = db.doc(`users/${tx.data().fromUid}`);
      const u = await t.get(uRef);
      t.update(uRef, { balance: round(u.data().balance + tx.data().amount) });
      t.update(txRef, { status: "failed" });
    } else if (s === "success" && (tx.data().status === "pending" || (tx.data().status === "success" && !tx.data().token && tok))) {
      t.update(txRef, { status: "success", ...(tok ? { token: String(tok) } : {}) });
    }
  });
}
export async function settleBill(ref, status) {
  const s = billState({ status });
  if (s === "pending") return;
  let d = {};
  if (s === "success") { try { d = await fw(`/bills/${encodeURIComponent(ref)}`); } catch {} }
  await applyBill(ref, s, d);
}

// Money arriving by bank transfer into a user's virtual account number.
export async function creditVirtual(id) {
  const v = await fw(`/transactions/${encodeURIComponent(id)}/verify`);
  if (v.status !== "successful" || v.currency !== "NGN") return;
  let uid = (await db.doc(`vaccounts/${v.tx_ref}`).get()).data()?.uid;
  if (!uid && v.customer?.email) {
    const q = await db.collection("users").where("email", "==", v.customer.email).limit(1).get();
    uid = q.docs[0]?.id;
  }
  if (!uid) return;
  const amt = Number(v.amount);
  await db.runTransaction(async (t) => {
    const txRef = db.doc(`transactions/vt_${id}`);
    if ((await t.get(txRef)).exists) return;
    const uRef = db.doc(`users/${uid}`);
    const u = await t.get(uRef);
    t.update(uRef, { balance: round(u.data().balance + amt) });
    t.set(txRef, { type: "fund", fromUid: null, toUid: uid, fromName: "Bank transfer", toName: u.data().name,
      amount: amt, note: "Deposit to your account number", status: "success", parties: [uid], createdAt: FV.serverTimestamp() });
  });
}
// ---------- Smile ID ----------
export const SMILE_ENV = process.env.SMILE_ENV === "production" ? "production" : "sandbox";
export const SMILE_BASE = SMILE_ENV === "production" ? "https://api.smileidentity.com" : "https://testapi.smileidentity.com";
export const idHash = (idType, idNumber) =>
  crypto.createHmac("sha256", process.env.SMILE_API_KEY).update(`${idType}:${idNumber}`).digest("hex");

export async function assertKyc(uid, amount) {
  const k = (await db.doc(`users/${uid}`).get()).data()?.kyc || {};
  if (!k.bvn) throw new Error("Verify your BVN and face in the Me tab before sending to banks");
  if (amount > 100000 && !k.nin) throw new Error("Transfers above ₦100,000 need NIN and face verification");
}

