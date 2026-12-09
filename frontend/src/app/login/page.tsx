"use client";
import { Eye, EyeOff, Loader2, Lock, ShieldCheck, Smartphone, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { BRAND } from "@/lib/brand";
import { KoshLogo } from "@/components/brand/KoshLogo";

export default function LoginPage() {
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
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
      const status = err instanceof ApiError ? err.status : 0;
      // Deliberately vague: never say more than "that didn't work".
      setError(
        status === 429
          ? (err as Error).message || "Too many attempts. Wait a few minutes, then try again."
          : status === 401 || status === 403
            ? "That didn't work. Check the password and try again."
            : "Kosh couldn't be reached. Is the laptop on and connected?",
      );
      setBusy(false);
    }
  };

  return (
    <div className="login-shell">
      <section className="login-art" aria-label={`${BRAND.name} introduction`}>
        {/* Original landscape artwork (no franchise art). */}
        <img src="/anime/shinobi/scene.svg" alt="" aria-hidden />
        <div className="login-brand">
          <KoshLogo size={40} />
          <div>
            <b>{BRAND.name.toUpperCase()}</b>
            <small>{BRAND.tagline}</small>
          </div>
        </div>
        <div>
          <h2>{BRAND.slogan}</h2>
          <p>A private, intelligent view of everything you own and owe: accounts, investments, cards, loans and the people you settle with.</p>
        </div>
        <div className="login-points">
          <span><ShieldCheck size={14} /> Your data stays on your own laptop</span>
          <span><Smartphone size={14} /> Phone access over your private Tailscale link</span>
          <span><WifiOff size={14} /> No ads, no trackers</span>
        </div>
      </section>
      <section className="login-panel">
        <form className="login-form" onSubmit={submit} noValidate>
          <div>
            <div className="eyebrow">Welcome back</div>
            <h1>Sign in to {BRAND.name}</h1>
            <p className="muted" style={{ margin: "4px 0 0" }}>Enter your Kosh password to open your dashboard.</p>
          </div>
          <label className="field" style={{ width: "100%" }}>
            <span className="sr-only">Password</span>
            <div className="login-field">
              <Lock size={16} aria-hidden />
              <input
                className="input"
                type={show ? "text" : "password"}
                autoComplete="current-password"
                placeholder="Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                aria-invalid={!!error}
                aria-describedby={error ? "login-error" : undefined}
                autoFocus
              />
              <button type="button" className="eye" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}>
                {show ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </label>
          {error && (
            <div className="field-error" id="login-error" role="alert">
              {error}
            </div>
          )}
          <button className="btn primary lg" style={{ width: "100%" }} disabled={busy || !password}>
            {busy ? (
              <>
                <Loader2 size={16} className="spin" /> Signing in…
              </>
            ) : (
              "Sign in"
            )}
          </button>
          <div className="login-note">
            <ShieldCheck size={14} aria-hidden style={{ flexShrink: 0, marginTop: 1 }} />
            <span>Signed sessions (HMAC, HttpOnly cookie). After a few wrong tries, sign-in pauses for 15 minutes.</span>
          </div>
        </form>
      </section>
    </div>
  );
}
