import React, { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api";
import "./styles.css";
import { Overview } from "./pages/Overview";
import { Videos } from "./pages/Videos";
import { VideoDetail } from "./pages/VideoDetail";
import { Library, ContentDetail } from "./pages/Library";
import { Approvals } from "./pages/Approvals";
import { Monetization } from "./pages/Monetization";
import { Business } from "./pages/Business";
import { Learning } from "./pages/Learning";
import { Settings } from "./pages/Settings";

function useRoute() {
  const [hash, setHash] = useState(location.hash.slice(1) || "/");
  useEffect(() => { const f = () => setHash(location.hash.slice(1) || "/"); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  return hash;
}

const NAV = [
  { g: "Performance", items: [["/", "Overview"], ["/videos", "Videos & comparisons"], ["/monetization", "Monetization"], ["/business", "Business"]] },
  { g: "Production", items: [["/library", "Content library"], ["/approvals", "Approvals & publishing"]] },
  { g: "Learning", items: [["/learning", "Rules & experiments"]] },
  { g: "System", items: [["/settings", "Integrations & health"]] },
];

function Login({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState(""); const [err, setErr] = useState("");
  return <div className="login card"><h1>Hold <span style={{ color: "var(--accent)" }}>Up</span> Studio</h1><p className="muted">Owner sign-in</p>
    <form onSubmit={async (e) => { e.preventDefault(); try { await api("/api/auth/login", { method: "POST", json: { password: pw } }); onDone(); } catch (x) { setErr((x as Error).message); } }}>
      <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Password" style={{ width: "100%" }} autoFocus />
      <div style={{ height: 8 }} /><button className="btn primary" style={{ width: "100%" }}>Sign in</button>
      {err && <div className="note bad">{err}</div>}
    </form></div>;
}

function App() {
  const route = useRoute();
  const [auth, setAuth] = useState<boolean | null>(null);
  const [menu, setMenu] = useState(false);
  const check = () => api("/api/auth/me").then((r) => setAuth(r.authenticated)).catch(() => setAuth(false));
  useEffect(() => { void check(); }, []);
  useEffect(() => setMenu(false), [route]);
  if (auth === null) return null;
  if (!auth) return <Login onDone={check} />;
  const [path, id] = (() => { const m = /^\/(video|content)\/(.+)$/.exec(route); return m ? [`/${m[1]}`, decodeURIComponent(m[2]!)] : [route.split("?")[0], undefined]; })();
  const page = path === "/video" ? <VideoDetail id={id!} /> : path === "/content" ? <ContentDetail id={id!} /> :
    ({ "/": <Overview />, "/videos": <Videos />, "/library": <Library />, "/approvals": <Approvals />, "/monetization": <Monetization />, "/business": <Business />, "/learning": <Learning />, "/settings": <Settings /> } as Record<string, React.ReactElement>)[path!] ?? <div className="empty">Not found</div>;
  return <div className="layout">
    <aside className={`side ${menu ? "open" : ""}`}>
      <div className="brand">Hold <span>Up</span> Studio</div>
      <nav className="nav">{NAV.map((g) => <div key={g.g}><div className="group">{g.g}</div>{g.items.map(([h, l]) => <a key={h} href={`#${h}`} className={path === h ? "active" : ""}>{l}</a>)}</div>)}</nav>
      <div style={{ padding: "16px 10px" }}><button className="btn" onClick={async () => { await api("/api/auth/logout", { method: "POST" }); setAuth(false); }}>Sign out</button></div>
    </aside>
    <main><button className="btn menu-btn" onClick={() => setMenu(!menu)}>☰ Menu</button>{page}</main>
  </div>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
