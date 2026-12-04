import React from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

const need = ["VITE_FIREBASE_API_KEY", "VITE_FIREBASE_AUTH_DOMAIN", "VITE_FIREBASE_PROJECT_ID", "VITE_FIREBASE_APP_ID"];
const missing = need.filter((k) => !import.meta.env[k]);
const root = createRoot(document.getElementById("root"));
if (missing.length) {
  root.render(<div style={{ padding: 24 }}><h2>Setup incomplete</h2><p>Missing in Vercel env vars: {missing.join(", ")}. Add them, then redeploy.</p></div>);
} else {
  import("./App.jsx").then((m) => root.render(<m.default />));
}
