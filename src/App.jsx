import { useEffect, useRef, useState } from "react";
import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  onAuthStateChanged, signOut, updateProfile,
} from "firebase/auth";
import { doc, onSnapshot, writeBatch, collection, query, where } from "firebase/firestore";
import { auth, db } from "./firebase.js";

const naira = (n) => "₦" + Number(n || 0).toLocaleString("en-NG", { minimumFractionDigits: 2 });
const genAccount = () => String(Math.floor(1e9 + Math.random() * 9e9));

function Logo({ size = 44 }) {
  return (
    <div className="logo" style={{ width: size, height: size, fontSize: size * 0.55 }}>F</div>
  );
}

function Splash() {
  return (
    <div className="splash">
      <Logo size={84} />
      <h1>Flare Bank</h1>
      <p>Money, made simple</p>
    </div>
  );
}

function Auth() {
  const [mode, setMode] = useState("login");
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setErr(""); setBusy(true);
    try {
      if (mode === "login") {
        await signInWithEmailAndPassword(auth, f.email, f.password);
      } else {
        if (f.name.trim().length < 2) throw new Error("Enter your full name");
        const cred = await createUserWithEmailAndPassword(auth, f.email, f.password);
        await updateProfile(cred.user, { displayName: f.name.trim() });
        const num = genAccount();
        const b = writeBatch(db);
        b.set(doc(db, "users", cred.user.uid), {
          name: f.name.trim(), email: f.email, accountNumber: num, balance: 0, createdAt: Date.now(),
        });
        b.set(doc(db, "accounts", num), { uid: cred.user.uid });
        await b.commit();
      }
    } catch (e2) {
      setErr(e2.message.replace("Firebase: ", "").replace(/\(auth\/.*\)\.?/, "").trim() || "Something went wrong");
    }
    setBusy(false);
  }

  return (
    <div className="auth">
      <Logo size={56} />
      <h2>{mode === "login" ? "Welcome back" : "Open your Flare account"}</h2>
      <form onSubmit={submit}>
        {mode === "signup" && <input placeholder="Full name" value={f.name} onChange={set("name")} required />}
        <input type="email" placeholder="Email address" value={f.email} onChange={set("email")} required />
        <input type="password" placeholder="Password (min 6 characters)" value={f.password} onChange={set("password")} minLength={6} required />
        {err && <div className="err">{err}</div>}
        <button className="btn" disabled={busy}>{busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}</button>
      </form>
      <p className="switch" onClick={() => { setErr(""); setMode(mode === "login" ? "signup" : "login"); }}>
        {mode === "login" ? "New to Flare Bank? Create account" : "Already have an account? Sign in"}
      </p>
    </div>
  );
}

const ACTIONS = [
  { k: "transfer", i: "⇄", t: "Transfer" },
  { k: "add", i: "＋", t: "Add money" },
  { k: "airtime", i: "☎", t: "Airtime" },
  { k: "data", i: "◔", t: "Data" },
  { k: "bills", i: "▤", t: "Bills" },
  { k: "tv", i: "▣", t: "TV" },
  { k: "betting", i: "◈", t: "Betting" },
  { k: "more", i: "⋯", t: "More" },
];

function Home({ p, go, toast }) {
  const [hide, setHide] = useState(false);
  return (
    <>
      <div className="hero">
        <div className="small">Hi, {p.name.split(" ")[0]}</div>
        <div className="small">Available balance</div>
        <div className="bal">{hide ? "₦ ••••••" : naira(p.balance)}
          <span className="eye" onClick={() => setHide(!hide)}>{hide ? "Show" : "Hide"}</span>
        </div>
        <div className="acct">{p.vaNumber ? `${p.vaBank} · ${p.vaNumber}` : `Flare account · ${p.accountNumber}`}</div>
      </div>
      <div className="grid">
        {ACTIONS.map((a) => (
          <button key={a.k} className="tile" onClick={() => ["transfer", "add", "airtime", "data", "tv", "bills"].includes(a.k) ? go(a.k) : toast(`${a.t} is not available yet`)}>
            <span className="ico">{a.i}</span>{a.t}
          </button>
        ))}
      </div>
    </>
  );
}

async function api(path, body, method = "POST") {
  const token = await auth.currentUser.getIdToken();
  const r = await fetch(path, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: method === "GET" ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: `Server error (${r.status}). Check Vercel logs.` }));
  if (!r.ok) throw new Error(j.error || "Request failed");
  return j;
}

function PinSetup() {
  const [pin, setPin] = useState(""); const [err, setErr] = useState("");
  async function save(e) { e.preventDefault(); try { await api("/api/pin", { pin }); } catch (x) { setErr(x.message); } }
  return (
    <form className="auth" onSubmit={save}>
      <Logo size={56} /><h2>Create your transaction PIN</h2>
      <p className="muted">You'll enter this 4-digit PIN every time you send money.</p>
      <input type="password" inputMode="numeric" maxLength={4} placeholder="4-digit PIN" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} required />
      {err && <div className="err">{err}</div>}
      <button className="btn">Save PIN</button>
    </form>
  );
}

function Transfer({ done }) {
  const [kind, setKind] = useState("flare");
  const [banks, setBanks] = useState([]);
  const [f, setF] = useState({ bankCode: "", accountNumber: "", amount: "", note: "", pin: "" });
  const [who, setWho] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const bankName = banks.find((b) => b.code === f.bankCode)?.name || "";

  useEffect(() => {
    if (kind === "bank" && !banks.length)
      api("/api/banks", null, "GET").then((j) => setBanks(j.banks)).catch((e) => setMsg({ ok: false, t: e.message }));
  }, [kind]);

  useEffect(() => {
    setWho(null);
    if (kind === "bank" && f.accountNumber.length === 10 && f.bankCode) {
      setWho({ ok: true, t: "Checking account…" });
      api(`/api/resolve?bankCode=${f.bankCode}&accountNumber=${f.accountNumber}`, null, "GET")
        .then((j) => setWho({ ok: true, verified: true, t: `${j.name} · ${bankName}` }))
        .catch((e) => setWho({ ok: false, t: e.message }));
    }
  }, [f.accountNumber, f.bankCode, kind]);

  async function send(e) {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      await api(kind === "flare" ? "/api/transfer" : "/api/withdraw", f);
      setMsg({ ok: true, t: kind === "flare" ? "Transfer successful" : "Transfer submitted. It will show as successful once the bank confirms." });
      setTimeout(done, 1800);
    } catch (e2) { setMsg({ ok: false, t: e2.message }); }
    setBusy(false);
  }

  return (
    <form className="panel" onSubmit={send}>
      <div className="seg">
        <button type="button" className={kind === "flare" ? "on" : ""} onClick={() => setKind("flare")}>To Flare</button>
        <button type="button" className={kind === "bank" ? "on" : ""} onClick={() => setKind("bank")}>To bank</button>
      </div>
      {kind === "bank" && (
        <select value={f.bankCode} onChange={set("bankCode")} required>
          <option value="">Select bank</option>
          {banks.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}
        </select>
      )}
      <input inputMode="numeric" maxLength={10} placeholder="10-digit account number" value={f.accountNumber} onChange={set("accountNumber")} required />
      {who && <div className={who.ok ? "ok" : "err"}>{who.t}</div>}
      <input inputMode="decimal" placeholder="Amount (₦)" value={f.amount} onChange={set("amount")} required />
      {kind === "flare" && <input placeholder="Note (optional)" value={f.note} onChange={set("note")} />}
      <input type="password" inputMode="numeric" maxLength={4} placeholder="Transaction PIN" value={f.pin} onChange={set("pin")} required />
      {msg && <div className={msg.ok ? "ok" : "err"}>{msg.t}</div>}
      <button className="btn" disabled={busy || (kind === "bank" && !who?.verified)}>{busy ? "Sending…" : "Send money"}</button>
    </form>
  );
}

function AddMoney({ p }) {
  const [amt, setAmt] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  async function pay(e) {
    e.preventDefault(); setBusy(true); setErr("");
    try { window.location.href = (await api("/api/fund", { amount: amt })).url; } catch (x) { setErr(x.message); setBusy(false); }
  }
  return (
    <form className="panel" onSubmit={pay}>
      <h3>Add money</h3>
      <input inputMode="decimal" placeholder="Amount (₦)" value={amt} onChange={(e) => setAmt(e.target.value)} required />
      {err && <div className="err">{err}</div>}
      <button className="btn" disabled={busy}>{busy ? "Opening payment…" : "Pay with card or bank"}</button>
      <p className="muted">Or transfer from any bank to: <b>{p.vaNumber ? `${p.vaBank} · ${p.vaNumber}` : p.accountNumber}</b></p>
    </form>
  );
}

const BILLS = {
  airtime: { title: "Buy airtime", amount: true, nets: [["mtn", "MTN"], ["glo", "Glo"], ["airtel", "Airtel"], ["9mobile", "9mobile"]] },
  data: { title: "Buy data", plans: true, nets: [["mtn", "MTN"], ["glo", "Glo"], ["airtel", "Airtel"], ["9mobile", "9mobile"]] },
  tv: { title: "TV subscription", plans: true, verify: true, idLabel: "Smartcard / IUC number",
    nets: [["dstv", "DStv"], ["gotv", "GOtv"], ["startimes", "Startimes"]] },
  bills: { title: "Electricity", amount: true, verify: true, meter: true, idLabel: "Meter number",
    nets: [["ikeja", "Ikeja"], ["eko", "Eko"], ["abuja", "Abuja"], ["kano", "Kano"], ["enugu", "Enugu"], ["portharcourt", "Port Harcourt"],
      ["ibadan", "Ibadan"], ["kaduna", "Kaduna"], ["benin", "Benin"], ["yola", "Yola"]] },
};

function Bill({ kind, done }) {
  const c = BILLS[kind];
  const [f, setF] = useState({ serviceID: c.nets[0][0], type: "prepaid", variation_code: "", billersCode: "", phone: "", amount: "", pin: "" });
  const [plans, setPlans] = useState([]);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  useEffect(() => {
    setPlans([]); setF((x) => ({ ...x, variation_code: "" }));
    if (c.plans) api(`/api/bills?action=variations&kind=${kind}&serviceID=${f.serviceID}`, null, "GET").then((j) => setPlans(j.plans)).catch((e) => setMsg({ ok: false, t: e.message }));
  }, [f.serviceID]);
  useEffect(() => {
    setName("");
    if (c.verify && f.serviceID !== "showmax" && f.billersCode.length >= 8) {
      const h = setTimeout(() => api(`/api/bills?action=verify&kind=${kind}&serviceID=${f.serviceID}&billersCode=${f.billersCode}&type=${f.type}`, null, "GET")
        .then((j) => setName(j.name)).catch(() => setName("Could not verify this number")), 500);
      return () => clearTimeout(h);
    }
  }, [f.billersCode, f.serviceID, f.type]);
  async function buy(e) {
    e.preventDefault(); setBusy(true); setMsg(null);
    try {
      const j = await api("/api/bills", { kind, ...f });
      setMsg({ ok: true, t: j.status === "pending" ? "Processing. Check History for the result." : "Purchase successful" });
      setTimeout(done, 1800);
    } catch (x) { setMsg({ ok: false, t: x.message }); }
    setBusy(false);
  }
  return (
    <form className="panel" onSubmit={buy}>
      <h3>{c.title}</h3>
      <select value={f.serviceID} onChange={set("serviceID")}>{c.nets.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>
      {c.meter && <select value={f.type} onChange={set("type")}><option value="prepaid">Prepaid</option><option value="postpaid">Postpaid</option></select>}
      {c.plans && (
        <select value={f.variation_code} onChange={set("variation_code")} required>
          <option value="">Select plan</option>
          {plans.map((p) => <option key={p.code} value={p.code}>{p.name} · {naira(p.amount)}</option>)}
        </select>
      )}
      {c.verify && <input placeholder={c.idLabel} value={f.billersCode} onChange={set("billersCode")} required />}
      {name && <div className="ok">{name}</div>}
      <input inputMode="numeric" maxLength={11} placeholder={c.verify ? "Your phone number" : "Recipient phone number"} value={f.phone} onChange={set("phone")} required />
      {c.amount && <input inputMode="decimal" placeholder="Amount (₦)" value={f.amount} onChange={set("amount")} required />}
      <input type="password" inputMode="numeric" maxLength={4} placeholder="Transaction PIN" value={f.pin} onChange={set("pin")} required />
      {msg && <div className={msg.ok ? "ok" : "err"}>{msg.t}</div>}
      <button className="btn" disabled={busy}>{busy ? "Processing…" : "Pay now"}</button>
    </form>
  );
}

function History({ uid }) {
  const [rows, setRows] = useState(null);
  useEffect(() => onSnapshot(query(collection(db, "transactions"), where("parties", "array-contains", uid)), (s) =>
    setRows(s.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)))
  ), [uid]);
  if (!rows) return <div className="panel muted">Loading…</div>;
  if (!rows.length) return <div className="panel muted">No transactions yet. Send or receive money to see it here.</div>;
  return (
    <div className="panel">
      <h3>Transactions</h3>
      {rows.map((t) => {
        const out = t.fromUid === uid;
        return (
          <div className="row" key={t.id}>
            <div>
              <b>{out ? `To ${t.toName}` : `From ${t.fromName}`}</b>
              <div className="muted">{t.createdAt ? new Date(t.createdAt.seconds * 1000).toLocaleString() : "Just now"}{t.note ? ` · ${t.note}` : ""}{t.token ? ` · ${t.token}` : ""}{t.status && t.status !== "success" ? ` · ${t.status === "failed" ? "failed, refunded" : t.status}` : ""}</div>
            </div>
            <b className={out ? "neg" : "pos"}>{out ? "-" : "+"}{naira(t.amount)}</b>
          </div>
        );
      })}
    </div>
  );
}

function Selfie({ onShot }) {
  const vid = useRef(null);
  const [stream, setStream] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!navigator.mediaDevices) { setErr("Camera not available. Open the app over https."); return; }
    let s;
    navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" } })
      .then((m) => { s = m; setStream(m); })
      .catch(() => setErr("Allow camera access in your browser to take the selfie."));
    return () => s?.getTracks().forEach((t) => t.stop());
  }, []);
  useEffect(() => { if (vid.current && stream) vid.current.srcObject = stream; }, [stream]);
  function snap() {
    const v = vid.current;
    if (!v || !v.videoWidth) return;
    const w = 480, h = Math.round((v.videoHeight / v.videoWidth) * w);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    c.getContext("2d").drawImage(v, 0, 0, w, h);
    onShot(c.toDataURL("image/jpeg", 0.85));
  }
  if (err) return <div className="err">{err}</div>;
  return (
    <>
      <video ref={vid} className="cam" autoPlay playsInline muted />
      <button type="button" className="btn dark" onClick={snap}>Take selfie</button>
    </>
  );
}

function Kyc({ id, note, onSkip }) {
  const [f, setF] = useState({ idNumber: "", phone: "" });
  const [shot, setShot] = useState(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState(false);
  const digits = (k) => (e) => setF({ ...f, [k]: e.target.value.replace(/\D/g, "") });

  async function verify(e) {
    e.preventDefault();
    if (!shot) return setErr("Take your selfie first");
    setBusy(true); setErr("");
    try { await api("/api/kyc-verify", { idType: id, ...f, selfie: shot }); setOk(true); }
    catch (x) { setErr(x.message); }
    setBusy(false);
  }

  return (
    <form className="auth" onSubmit={verify}>
      <Logo size={56} />
      <h2>Verify your {id} and face</h2>
      <p className="muted">
        {id === "BVN"
          ? "Enter your BVN and take a selfie. This opens your Flare account number. We never store your BVN."
          : "Enter your NIN and take a selfie. This raises your transfer limit."}
        {" "}Face the camera in good light, no hat or sunglasses.
      </p>
      <input inputMode="numeric" maxLength={11} placeholder={`${id} (11 digits)`} value={f.idNumber} onChange={digits("idNumber")} required />
      {id === "BVN" && <input inputMode="numeric" maxLength={11} placeholder="Phone number (08012345678)" value={f.phone} onChange={digits("phone")} required />}
      {shot ? (
        <>
          <img className="cam" src={shot} alt="Your selfie" />
          <p className="switch" onClick={() => setShot(null)}>Retake selfie</p>
        </>
      ) : <Selfie onShot={setShot} />}
      {ok && <div className="ok">Verified! Updating your account…</div>}
      {(err || note) && <div className="err">{err || note}</div>}
      <button className="btn" disabled={busy || ok || !shot}>{busy ? "Verifying…" : "Verify"}</button>
      {onSkip && <p className="switch" onClick={onSkip}>Skip for now</p>}
    </form>
  );
}
function Me({ p, onVerify }) {
  const k = p.kyc || {};
  return (
    <div className="panel">
      <h3>{p.name}</h3>
      <p className="muted">{p.email}</p>
      <p className="muted">Account number: {p.vaNumber ? `${p.vaBank} · ${p.vaNumber}` : p.accountNumber}</p>
      {[["BVN", "BVN + face check"], ["NIN", "NIN + face check"]].map(([id, label]) => (
        <div className="row" key={id}>
          <span>{label}</span>
          {k[id.toLowerCase()]
            ? <b className="pos">Verified</b>
            : <button type="button" className="btn" style={{ padding: "8px 14px" }} onClick={() => onVerify(id)}>Verify</button>}
        </div>
      ))}
      <button className="btn dark" onClick={() => signOut(auth)}>Sign out</button>
    </div>
  );
}

export default function App() {
  const [splash, setSplash] = useState(true);
  const [user, setUser] = useState(undefined);
  const [p, setP] = useState(null);
  const [tab, setTab] = useState("home");
  const [note, setNote] = useState("");
  const [skip, setSkip] = useState(false);
  const [kycId, setKycId] = useState(null);

  useEffect(() => { const t = setTimeout(() => setSplash(false), 2000); return () => clearTimeout(t); }, []);
  useEffect(() => onAuthStateChanged(auth, (u) => { setUser(u); if (!u) { setP(null); setTab("home"); } }), []);
  useEffect(() => {
    if (!user) return;
    return onSnapshot(doc(db, "users", user.uid), (s) => s.exists() && setP(s.data()));
  }, [user]);

  const toast = (m) => { setNote(m); setTimeout(() => setNote(""), 2600); };

  useEffect(() => {
    if (!user) return;
    const q = new URLSearchParams(location.search);
    const ref = q.get("status") === "cancelled" ? null : q.get("tx_ref");
    if (ref) api("/api/verify", { reference: ref }).then(() => toast("Wallet funded")).catch((e) => toast(e.message)).finally(() => history.replaceState({}, "", "/"));
  }, [user]);

  useEffect(() => { if (kycId && p?.kyc?.[kycId.toLowerCase()]) setKycId(null); }, [p, kycId]);

  if (splash || user === undefined) return <Splash />;
  if (!user) return <Auth />;
  if (!p) return <Splash />;
  if (!p.hasPin) return <PinSetup />;
  if (kycId) return <Kyc id={kycId} email={user.email} note={p.kycNote} onSkip={() => setKycId(null)} />;
  if (!p.kyc?.bvn && !skip) return <Kyc id="BVN" email={user.email} note={p.kycNote} onSkip={() => setSkip(true)} />;

  const view = { home: <Home p={p} go={setTab} toast={toast} />, transfer: <Transfer done={() => setTab("home")} />,
    add: <AddMoney p={p} />,
    ...Object.fromEntries(["airtime", "data", "tv", "bills"].map((k) => [k, <Bill key={k} kind={k} done={() => setTab("home")} />])), history: <History uid={user.uid} />, me: <Me p={p} onVerify={setKycId} /> }[tab];

  return (
    <div className="app">
      <header><Logo size={32} /><b>Flare Bank</b></header>
      <main>{view}</main>
      {note && <div className="toast">{note}</div>}
      <nav>
        {[["home", "⌂", "Home"], ["transfer", "⇄", "Transfer"], ["history", "☰", "History"], ["me", "☺", "Me"]].map(([k, i, t]) => (
          <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}><span>{i}</span>{t}</button>
        ))}
      </nav>
    </div>
  );
}
