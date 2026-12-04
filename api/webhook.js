import crypto from "crypto";
import { creditFund, creditVirtual, settleWithdrawal, settleBill } from "./_lib.js";

export default async function handler(req, res) {
  const h = String(req.headers["verif-hash"] || ""), k = String(process.env.FLW_WEBHOOK_HASH || "");
  if (!k || h.length !== k.length || !crypto.timingSafeEqual(Buffer.from(h), Buffer.from(k))) return res.status(401).end();
  try {
    const d = req.body?.data || {};
    const ref = [d.customer_reference, d.reference, d.tx_ref].find((x) => /^(fund|wd|bl)_/.test(String(x || "")));
    if (ref?.startsWith("fund_")) await creditFund(ref);
    else if (ref?.startsWith("wd_")) await settleWithdrawal(ref, d.status);
    else if (ref?.startsWith("bl_")) await settleBill(ref, d.status);
    else if (d.id && String(d.status).toLowerCase() === "successful") await creditVirtual(d.id);
    res.status(200).json({ ok: true });
  } catch (e) { console.error(e.message); res.status(500).json({ error: "retry" }); }
}
