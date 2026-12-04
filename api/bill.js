import crypto from "crypto";
import { db, FV, authed, checkPin, round, fw, billState, applyBill } from "./_lib.js";

const CAT = { airtime: "AIRTIME", data: "MOBILEDATA", tv: "CABLEBILLS" };
const MATCH = { mtn: /mtn/i, glo: /glo/i, airtel: /airtel/i, "9mobile": /9mobile|etisalat/i, dstv: /dstv/i, gotv: /gotv/i, startimes: /startimes/i };
const ELECTRIC = { ikeja: "BIL113", eko: "BIL112", ibadan: "BIL114", enugu: "BIL115", portharcourt: "BIL116",
  benin: "BIL117", yola: "BIL118", kaduna: "BIL119", kano: "BIL120", abuja: "BIL204" };
const KEYS = { airtime: ["mtn", "glo", "airtel", "9mobile"], data: ["mtn", "glo", "airtel", "9mobile"],
  tv: ["dstv", "gotv", "startimes"], bills: Object.keys(ELECTRIC) };
const LIMITS = { airtime: [50, 50000], bills: [500, 200000] };
const asList = (d) => (Array.isArray(d) ? d : d?.data || d?.bill_items || []);

async function lookup(kind, key, type) {
  if (!KEYS[kind]?.includes(key)) throw new Error("Unknown service");
  let code = ELECTRIC[key];
  if (kind !== "bills") {
    const billers = asList(await fw(`/billers?category=${CAT[kind]}&country=NG`));
    const b = billers.find((x) => MATCH[key].test(`${x.name} ${x.short_name || ""}`));
    if (!b) throw new Error("This service is not available right now");
    code = b.biller_code;
  }
  let items = asList(await fw(`/billers/${code}/items`));
  if (kind === "bills") {
    const typed = items.filter((i) => new RegExp(type === "postpaid" ? "postpaid" : "prepaid", "i").test(i.name));
    if (typed.length) items = typed;
  }
  if (!items.length) throw new Error("No products found for this service");
  return { code, items };
}

export default async function handler(req, res) {
  try {
    const uid = await authed(req);

    if (req.method === "GET") {
      const { action, kind, serviceID, billersCode, type } = req.query;
      const { code, items } = await lookup(kind, serviceID, type);
      if (action === "variations") return res.json({ plans: items.map((i) => ({ code: i.item_code, name: i.name, amount: Number(i.amount) })) });
      if (action === "verify") {
        const d = await fw(`/bill-items/${items[0].item_code}/validate?code=${code}&customer=${encodeURIComponent(billersCode)}`);
        return res.json({ name: d.name });
      }
      throw new Error("Bad request");
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

    const { kind, serviceID, phone, billersCode, variation_code, type, amount, pin } = req.body || {};
    if (!/^0\d{10}$/.test(String(phone))) throw new Error("Enter a valid 11-digit phone number");
    const { code, items } = await lookup(kind, serviceID, type);

    let item = items[0], amt;
    if (kind === "data" || kind === "tv") {
      item = items.find((i) => i.item_code === variation_code);
      if (!item) throw new Error("Choose a plan");
      amt = round(Number(item.amount)); // price always comes from Flutterwave, never from the app
    } else {
      amt = round(Number(amount));
      const [lo, hi] = LIMITS[kind];
      if (!(amt >= lo && amt <= hi)) throw new Error(`Amount must be between ₦${lo} and ₦${hi.toLocaleString()}`);
    }
    if (!(amt > 0)) throw new Error("Invalid amount");
    const customer = kind === "airtime" || kind === "data" ? String(phone) : String(billersCode);
    await checkPin(uid, pin);

    const ref = "bl_" + crypto.randomUUID();
    const uRef = db.doc(`users/${uid}`), txRef = db.doc(`transactions/${ref}`);
    await db.runTransaction(async (t) => {
      const u = await t.get(uRef);
      if (u.data().balance < amt) throw new Error("Insufficient balance");
      t.update(uRef, { balance: round(u.data().balance - amt) });
      t.set(txRef, { type: "bill", fromUid: uid, toUid: null, fromName: u.data().name, toName: `${serviceID} ${customer}`,
        amount: amt, note: kind, status: "pending", parties: [uid], createdAt: FV.serverTimestamp() });
    });

    let d;
    try {
      d = await fw(`/billers/${code}/items/${item.item_code}/payment`, "POST",
        { country: "NG", customer_id: customer, amount: amt, reference: ref, callback_url: `https://${req.headers.host}/api/webhook` });
    } catch (e) {
      if (!e.provider) return res.json({ ok: true, status: "pending" }); // network doubt: webhook settles it
      await applyBill(ref, "failed");
      throw e;
    }
    await applyBill(ref, billState(d, "success"), d);
    if (kind === "bills") { try { await applyBill(ref, "success", await fw(`/bills/${ref}`)); } catch {} } // fetch prepaid token
    res.json({ ok: true, status: "success" });
  } catch (e) { res.status(400).json({ error: e.message }); }
}
