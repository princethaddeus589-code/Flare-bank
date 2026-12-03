import { useEffect, useState } from "react";
import { onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut } from "firebase/auth";
import { doc, onSnapshot, collection, query, orderBy, limit } from "firebase/firestore";
import { auth, db, call } from "./firebase";

const N = (k) => "₦" + (k / 100).toLocaleString("en-NG", { minimumFractionDigits: 2 });
const email = (p) => p.replace(/\D/g, "").slice(-10) + "@flarebank.app";
const CODES = {
  "auth/invalid-credential": "Incorrect phone number or password",
  "auth/wrong-password": "Incorrect phone number or password",
  "auth/user-not-found": "Incorrect phone number or password",
  "auth/email-already-in-use": "This phone number already has an account",
  "auth/weak-password": "Password must be at least 6 characters",
  "auth/too-many-requests": "Too many attempts. Try again later.",
  "auth/network-request-failed": "No internet connection",
};
const msg = (e) => CODES[e.code] || (e.message || "Something went wrong").replace(/^.*?: /, "").replace(/\s*\(.*\)$/, "");
const NET = ["MTN", "Airtel", "Glo", "9mobile"].map((v) => ({ v, t: v }));
const PLANS = [["d500mb", "500MB – 7 days", 300], ["d1gb", "1GB – 7 days", 500], ["d2gb", "2GB – 30 days", 1000], ["d5gb", "5GB – 30 days", 2000], ["d10gb", "10GB – 30 days", 3500]].map(([v, n, p]) => ({ v, t: `${n} — ₦${p}` }));
const PIN = { n: "pin", l: "Transaction PIN", t: "password", m: 4 };

function Form({ title, sub, fields, run, say, done, btn, children }) {
  const [v, setV] = useState({}), [busy, setBusy] = useState(false);
  const val = (f) => v[f.n] ?? (f.o ? f.o[0].v : "");
  const all = () => Object.fromEntries(fields.map((f) => [f.n, val(f)]));
  const submit = async (e) => {
    e.preventDefault(); setBusy(true);
    try { say(await run(all()) || "Done ✓", 1); setV({}); done?.(); } catch (er) { say(msg(er)); }
    setBusy(false);
  };
  return (<>
    <div className="hd"><b>{title}</b></div>{sub && <p className="mut">{sub}</p>}
    <form onSubmit={submit}>
      {fields.map((f) => (<div key={f.n}><label>{f.l}</label>
        {f.o ? <select value={val(f)} onChange={(e) => setV({ ...v, [f.n]: e.target.value })}>{f.o.map((o) => <option key={o.v} value={o.v}>{o.t}</option>)}</select>
          : <input type={f.t || "text"} inputMode={f.t === "number" || f.m ? "numeric" : undefined} maxLength={f.m} value={v[f.n] || ""} onChange={(e) => setV({ ...v, [f.n]: e.target.value })} required />}</div>))}
      {children?.(all())}
      <button className="btn" disabled={busy}>{busy ? "Please wait…" : btn}</button>
    </form></>);
}

function Who({ acct }) {
  const [n, setN] = useState("");
  useEffect(() => {
    setN(""); if ((acct || "").replace(/\D/g, "").length < 10) return;
    call("lookup", { acct }).then((r) => setN("✓ " + r.name)).catch(() => setN("Account not found"));
  }, [acct]);
  return <div className="who">{n}</div>;
}

function Auth({ say }) {
  const [mode, setMode] = useState("login");
  const fields = mode === "login"
    ? [{ n: "phone", l: "Phone number", t: "tel" }, { n: "pw", l: "Password", t: "password" }]
    : [{ n: "name", l: "Full name" }, { n: "phone", l: "Phone number (your account number)", t: "tel" }, { n: "pw", l: "Password (min. 6 characters)", t: "password" }, { ...PIN, l: "4-digit transaction PIN" }];
  const run = async (v) => {
    if (mode === "login") { await signInWithEmailAndPassword(auth, email(v.phone), v.pw); return "Welcome back 👋"; }
    if (!/^\d{4}$/.test(v.pin)) throw new Error("PIN must be 4 digits");
    const c = await createUserWithEmailAndPassword(auth, email(v.phone), v.pw);
    try { await call("createProfile", { name: v.name, phone: v.phone, pin: v.pin }); }
    catch (e) { await c.user.delete(); throw e; }
    return "Welcome to Flare Bank 🔥";
  };
  return (<div className="auth">
    <div className="top"><div className="logo">F</div><h2>Flare <span className="red">Bank</span></h2>
      <p className="mut">{mode === "login" ? "Welcome back. Sign in to continue." : "Open your free account in seconds."}</p></div>
    <div className="tabs"><button className={mode === "login" ? "on" : ""} onClick={() => setMode("login")}>Sign in</button>
      <button className={mode === "signup" ? "on" : ""} onClick={() => setMode("signup")}>Create account</button></div>
    <Form key={mode} fields={fields} run={run} say={say} btn={mode === "login" ? "Sign in" : "Create account"} />
  </div>);
}

export default function App() {
  const [u, setU] = useState(undefined), [p, setP] = useState(null), [tx, setTx] = useState([]);
  const [view, setView] = useState("home"), [splash, setSplash] = useState(true), [t, setT] = useState(null), [hide, setHide] = useState(false);
  const say = (m, ok) => { setT({ m, ok }); setTimeout(() => setT(null), 3000); };
  useEffect(() => {
    setTimeout(() => setSplash(false), 1800);
    if (new URLSearchParams(location.search).get("reference")) { history.replaceState({}, "", "/"); setTimeout(() => say("Payment received. Your balance will update shortly.", 1), 2000); }
    return onAuthStateChanged(auth, setU);
  }, []);
  useEffect(() => {
    if (!u) { setP(null); setTx([]); return; }
    const a = onSnapshot(doc(db, "users", u.uid), (s) => setP(s.data() || null));
    const b = onSnapshot(query(collection(db, "users", u.uid, "tx"), orderBy("date", "desc"), limit(50)), (s) => setTx(s.docs.map((d) => d.data())));
    return () => { a(); b(); };
  }, [u]);

  const toastEl = t && <div id="toast" className={t.ok ? "ok" : ""}>{t.m}</div>;
  if (splash || u === undefined) return <div className="splash"><div className="logo">F</div><h1>Flare <span>Bank</span></h1></div>;
  if (!u) return <>{toastEl}<Auth say={say} /></>;
  if (!p) return <div className="splash"><small>Setting up your account…</small></div>;

  const go = (v) => { setView(v); scrollTo(0, 0); };
  const home = () => go("home");
  const list = (n) => tx.slice(0, n).map((x, i) => (
    <div className="tx" key={i}><div className={"ic " + x.type}>{x.type === "credit" ? "↓" : "↑"}</div>
      <div className="g"><b>{x.title}</b><small>{x.date?.toDate().toLocaleString()}</small></div>
      <b className={x.type === "credit" ? "credit" : ""}>{x.type === "credit" ? "+" : "-"}{N(x.amt)}</b></div>));
  const buy = (type, extra) => (v) => call("purchase", { type, ...v, ...extra(v) });
  const V = {
    home: <>
      <div className="hd"><div><small className="mut">Hello 👋</small><br /><b>{p.name}</b></div><div className="av">{p.name[0].toUpperCase()}</div></div>
      <div className="bal"><small>Available balance <button className="eye" onClick={() => setHide(!hide)}>{hide ? "Show" : "Hide"}</button></small>
        <h2>{hide ? "₦ ••••••" : N(p.bal)}</h2><button onClick={() => go("add")}>＋ Add Money</button></div>
      <div className="grid">{[["transfer", "⇄", "Transfer"], ["add", "＋", "Add Money"], ["airtime", "☎", "Airtime"], ["data", "◔", "Data"], ["bills", "▤", "Bills"], ["history", "☰", "History"]].map(([k, i, l]) =>
        <button key={k} className="tile" onClick={() => go(k)}><i>{i}</i>{l}</button>)}</div>
      <h3>Recent transactions</h3>{list(5).length ? list(5) : <p className="mut">No transactions yet.</p>}</>,
    transfer: <><Form title="Transfer" sub="Send money instantly to any Flare Bank account." btn="Send money" say={say} done={home}
      fields={[{ n: "acct", l: "Recipient account number", t: "tel", m: 11 }, { n: "amt", l: "Amount (₦)", t: "number" }, PIN]}
      run={(v) => call("transfer", v)}>{(v) => <Who acct={v.acct} />}</Form>
      <p className="mut" style={{ marginTop: 14 }}>Your account number: <b>{p.acct}</b></p></>,
    add: <Form title="Add Money" sub="Pay securely with card, bank or USSD (Paystack)." btn="Continue to payment" say={say}
      fields={[{ n: "amt", l: "Amount (₦)", t: "number" }]}
      run={async (v) => { const r = await call("initPayment", v); location.href = r.url; }} />,
    airtime: <Form title="Buy Airtime" btn="Buy airtime" say={say} done={home} fields={[{ n: "net", l: "Network", o: NET }, { n: "phone", l: "Phone number", t: "tel", m: 11 }, { n: "amount", l: "Amount (₦)", t: "number" }, PIN]} run={buy("airtime", () => ({}))} />,
    data: <Form title="Buy Data" btn="Buy data" say={say} done={home} fields={[{ n: "net", l: "Network", o: NET }, { n: "phone", l: "Phone number", t: "tel", m: 11 }, { n: "planId", l: "Data plan", o: PLANS }, PIN]} run={buy("data", () => ({}))} />,
    bills: <Form title="Pay Bills" btn="Pay bill" say={say} done={home} fields={[{ n: "provider", l: "Provider", o: ["Electricity (prepaid)", "Electricity (postpaid)", "DStv", "GOtv", "Startimes"].map((v) => ({ v, t: v })) }, { n: "number", l: "Meter / Smartcard number", t: "tel" }, { n: "amount", l: "Amount (₦)", t: "number" }, PIN]} run={buy("bill", () => ({}))} />,
    history: <><div className="hd"><b>Transaction History</b></div>{list(50)}</>,
    me: <><div style={{ textAlign: "center", margin: "10px 0 20px" }}><div className="av" style={{ width: 72, height: 72, fontSize: 28, margin: "auto" }}>{p.name[0].toUpperCase()}</div>
      <h2 style={{ marginTop: 10 }}>{p.name}</h2><p className="mut">Account no: {p.acct}</p></div>
      <button className="btn out" onClick={() => signOut(auth)}>Sign out</button></>,
  };
  return (<>{toastEl}<main>{V[view]}</main>
    <nav>{[["home", "⌂", "Home"], ["transfer", "⇄", "Transfer"], ["add", "＋", "Add Money"], ["data", "◔", "Buy Data"], ["me", "☻", "Me"]].map(([k, i, l]) =>
      <button key={k} className={view === k ? "on" : ""} onClick={() => go(k)}><span>{i}</span>{l}</button>)}</nav></>);
}
