"use client";
import { Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { BRAND } from "@/lib/brand";

export default function LoginPage() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const next = () => {
    const n = new URLSearchParams(window.location.search).get("next");
    return n && n.startsWith("/") && !n.startsWith("//") ? n : "/";
  };

  useEffect(() => {
    api<{ signed_in: boolean }>("/api/auth/status")
      .then((s) => s.signed_in && window.location.replace(next()))
      .catch(() => null);
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/login", { method: "POST", json: { password } });
      window.location.replace(next());
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <div className="brand-mark" style={{ width: 48, height: 48, fontSize: 24, borderRadius: 13 }} aria-hidden>
          {BRAND.mark}
        </div>
        <h1>{BRAND.name}</h1>
        <p className="muted">{BRAND.description}</p>
        <label className="field" style={{ width: "100%", marginTop: 18 }}>
          <span className="sr-only">Password</span>
          <div className="login-input">
            <Lock size={16} aria-hidden />
            <input className="input" type="password" autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
          </div>
        </label>
        {error && <div className="field-error" role="alert">{error}</div>}
        <button className="btn primary lg" style={{ width: "100%", marginTop: 12 }} disabled={busy || !password}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}
