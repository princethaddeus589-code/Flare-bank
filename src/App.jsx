import { useEffect, useState } from "react";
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
        <div className="acct">Flare account · {p.accountNumber}</div>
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
