import crypto from "crypto";
import { db, authed, SMILE_BASE, SMILE_ENV } from "./_lib.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  try {
    const uid = await authed(req);
    const { idType, phone } = req.body || {};
    if (!["BVN", "NIN"].includes(idType)) throw new Error("Unsupported ID type");
    if (!/^0\d{10}$/.test(String(phone))) throw new Error("Enter a valid 11-digit phone number");
    const user = (await db.doc(`users/${uid}`).get()).data();
    if (user?.kyc?.[idType.toLowerCase()]) throw new Error(`${idType} is already verified`);

    const fd = new FormData();
    fd.append("partner_id", process.env.SMILE_PARTNER_ID);
    const r = await fetch(`${SMILE_BASE}/v3/token`, {
      method: "POST",
      headers: { "smileid-partner-id": process.env.SMILE_PARTNER_ID, "smileid-api-key": process.env.SMILE_API_KEY, Accept: "application/json" },
      body: fd,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.token) throw new Error("Could not start verification. Check your Smile ID keys.");

    const ref = "kyc_" + crypto.randomUUID();
    await db.doc(`kycSessions/${ref}`).set({ uid, idType, phone, status: "started", createdAt: Date.now() });
    res.json({
      token: j.token, ref, partnerId: process.env.SMILE_PARTNER_ID, environment: SMILE_ENV,
      callbackUrl: `https://${req.headers.host}/api/smile-webhook`,
    });
  } catch (e) { res.status(400).json({ error: e.message }); }
}
