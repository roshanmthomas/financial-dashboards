"use client";
/**
 * v29.23 phone alerts (Web Push) and the iPhone home-screen install hint.
 *
 * iPhone rules: push works only in the home-screen app (iOS 16.4+), over
 * HTTPS (tailscale serve gives that), and the permission prompt may only be
 * shown right after a tap. So "Turn on alerts" asks for permission inside its
 * click handler and nothing asks on page load.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { BellRing, BellOff, Send, Share, Smartphone, SquarePlus, X } from "lucide-react";
import { ChartCard, StatLine, StatusBadge } from "@/components/ui";
import { toast } from "@/components/Toast";
import { api, invalidate, useApi } from "@/lib/api";

type Device = { id: number; device_name: string | null; service: string; created_at: string | null; last_sent_at: string | null; last_error: string | null; endpoint_tail: string };
type PushSettings = { bills: boolean; other_bills: boolean; big_spend: boolean; budget: boolean; sip: boolean; friends: boolean; balance: boolean; days_before: number; big_spend_min: number; budget_pct: number };
type Status = {
  available: boolean;
  public_key: string | null;
  settings: PushSettings;
  devices: Device[];
  history: { at: string; kind: string; title: string; body: string }[];
  last_run: { at: string; reason: string; new: number; pushed: number } | null;
  alert_time: string;
  laptop_note: string;
};
type Preview = { key: string; kind: string; title: string; body: string; already_sent: boolean };

export type Env = { ios: boolean; standalone: boolean; pushApi: boolean; secure: boolean };

export function useDeviceEnv(): Env | null {
  const [env, setEnv] = useState<Env | null>(null);
  useEffect(() => {
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
    const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia("(display-mode: standalone)").matches;
    setEnv({ ios, standalone, pushApi: "serviceWorker" in navigator && "PushManager" in window && "Notification" in window, secure: window.isSecureContext });
  }, []);
  return env;
}

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1)) return "iPad";
  if (/Android/.test(ua)) return "Android phone";
  if (/Windows/.test(ua)) return "Windows browser";
  if (/Macintosh/.test(ua)) return "Mac browser";
  return "Browser";
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!("serviceWorker" in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

const ALERTS: { key: keyof PushSettings; label: string; note: (s: PushSettings) => string }[] = [
  { key: "bills", label: "Card bills and loan EMIs", note: (s) => `${s.days_before} days before and on the due day, until marked paid` },
  { key: "balance", label: "Keep money in the bank", note: (s) => `How much to keep and where, ${s.days_before} days before SIPs and EMIs go out, and the day before if you are short` },
  { key: "friends", label: "Friends' repayments", note: (s) => `When a friend's EMI share is due in ${s.days_before} days, and if it's a day late` },
  { key: "big_spend", label: "Big spends from bank emails", note: (s) => `Any imported spend of ₹${s.big_spend_min.toLocaleString("en-IN")} or more (after the 8 AM, 1 PM and 8 PM email checks)` },
  { key: "budget", label: "Budgets running out", note: (s) => `When a budget reaches ${s.budget_pct}% and again at 100%` },
  { key: "sip", label: "SIP debited", note: () => "When a SIP confirmation email arrives" },
  { key: "other_bills", label: "Premiums and other bills", note: () => "Insurance, RDs, recurring bills and repayments you pay" },
];

/** How to add Kosh to the iPhone home screen (shown in Safari, not in the app). */
export function IosInstallSteps({ compact }: { compact?: boolean }) {
  return (
    <div className="ios-install" role="note">
      <Smartphone size={18} aria-hidden style={{ flexShrink: 0, marginTop: 2 }} />
      <div className="small">
        <strong>Add Kosh to your Home Screen{compact ? "" : " to get alerts"}</strong>
        <ol>
          <li>In Safari, tap <Share size={13} className="share-glyph" aria-label="Share" /> Share at the bottom of the screen.</li>
          <li>Scroll and tap <SquarePlus size={13} className="share-glyph" aria-hidden /> <b>Add to Home Screen</b>, then <b>Add</b>.</li>
          <li>Open Kosh from its new icon{compact ? "." : ", come back here and tap Turn on alerts."}</li>
        </ol>
      </div>
    </div>
  );
}

const HINT_KEY = "kosh.ioshint.v2923";

/** One-time hint on iPhone Safari: Kosh works best as a home-screen app. */
export function IosInstallHint() {
  const env = useDeviceEnv();
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!env || !env.ios || env.standalone) return;
    try { setShow(localStorage.getItem(HINT_KEY) !== "done"); } catch { /* private mode */ }
  }, [env]);
  if (!show) return null;
  const close = () => {
    try { localStorage.setItem(HINT_KEY, "done"); } catch { /* ignore */ }
    setShow(false);
  };
  return (
    <div style={{ position: "relative" }}>
      <IosInstallSteps compact />
      <button type="button" className="icon-btn" aria-label="Close" onClick={close} style={{ position: "absolute", top: 6, right: 6 }}><X size={15} /></button>
    </div>
  );
}

export function PhoneAlertsPanel() {
  const env = useDeviceEnv();
  const st = useApi<Status>("/api/push/status");
  const preview = useApi<Preview[]>("/api/push/preview");
  const [mine, setMine] = useState<string | null>(null);
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">("default");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!env) return;
    setPerm(env.pushApi ? Notification.permission : "unsupported");
    currentSubscription().then((s) => setMine(s?.endpoint ?? null)).catch(() => setMine(null));
  }, [env]);

  const s = st.data;
  const onThisDevice = !!(mine && s?.devices.some((d) => mine.endsWith(d.endpoint_tail)));
  const needsInstall = !!env && env.ios && !env.standalone;

  async function turnOn() {
    if (!s?.public_key) return;
    setBusy(true);
    try {
      // Must be the first await after the tap: iOS only allows the prompt from a gesture.
      const p = await Notification.requestPermission();
      setPerm(p);
      if (p !== "granted") {
        toast(p === "denied" ? "Notifications are blocked. Allow them in iPhone Settings → Notifications → Kosh." : "Alerts weren't turned on", "error");
        return;
      }
      let reg = await navigator.serviceWorker.getRegistration();
      if (!reg) reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(s.public_key) }));
      await api("/api/push/subscribe", { method: "POST", json: { subscription: sub.toJSON(), device_name: deviceName() } });
      setMine(sub.endpoint);
      invalidate();
      await api("/api/push/test", { method: "POST", json: { endpoint: sub.endpoint } }).catch(() => undefined);
      toast("Alerts are on. A test alert is on its way.");
    } catch (e) {
      toast(`Couldn't turn on alerts: ${(e as Error).message}`, "error");
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    try {
      const sub = await currentSubscription();
      if (sub) {
        await api("/api/push/unsubscribe", { method: "POST", json: { endpoint: sub.endpoint } });
        await sub.unsubscribe();
      }
      setMine(null);
      invalidate();
      toast("Alerts are off on this device");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    try {
      const r = await api<{ sent: number; devices: number; failed: { error: string }[] }>("/api/push/test", { method: "POST", json: {} });
      invalidate();
      toast(r.sent ? `Test alert sent to ${r.sent} device${r.sent > 1 ? "s" : ""}` : `Not delivered: ${r.failed[0]?.error ?? "unknown error"}`, r.sent ? "info" : "error");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function save(patch: Partial<PushSettings>) {
    try {
      await api("/api/push/settings", { method: "PUT", json: patch });
      invalidate();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  async function removeDevice(id: number) {
    await api("/api/push/unsubscribe", { method: "POST", json: { id } });
    invalidate();
  }

  return (
    <div className="grid g-2">
      <ChartCard
        title="Phone alerts"
        subtitle="Push notifications on your iPhone, even when Kosh is closed"
        action={<StatusBadge tone={onThisDevice ? "positive" : ""} label={onThisDevice ? "On for this device" : "Off on this device"} />}
      >
        {needsInstall && <IosInstallSteps />}
        {s && !s.available && (
          <p className="small" style={{ color: "var(--neg)" }}>The laptop is missing the alerts package. Run start.bat once (it installs it) and reload.</p>
        )}
        {env && !env.secure && (
          <p className="small muted">Alerts need the secure Tailscale address (https://…ts.net). Open Kosh through that link on your phone.</p>
        )}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "6px 0 12px" }}>
          {onThisDevice ? (
            <>
              <button className="btn sm" disabled={busy} onClick={test}><Send size={14} /> Send a test alert</button>
              <button className="btn ghost sm" disabled={busy} onClick={turnOff}><BellOff size={14} /> Turn off on this device</button>
            </>
          ) : (
            <button
              className="btn primary"
              disabled={busy || !s?.available || !env?.pushApi || needsInstall || perm === "denied"}
              onClick={turnOn}
            >
              <BellRing size={15} /> Turn on alerts
            </button>
          )}
          {!onThisDevice && !!s?.devices.length && (
            <button className="btn ghost sm" disabled={busy} onClick={test}><Send size={14} /> Test my other devices</button>
          )}
        </div>
        {perm === "denied" && <p className="small" style={{ color: "var(--neg)" }}>Notifications are blocked for Kosh. On iPhone: Settings → Notifications → Kosh → Allow Notifications.</p>}
        {env && !env.pushApi && !needsInstall && <p className="small muted">This browser can't receive push alerts.</p>}
        <div className="stat-list">
          <StatLine label="Daily check" value={`${s?.alert_time ?? "09:00"} India time`} />
          <StatLine label="Email-based alerts" value="Right after 8 AM, 1 PM, 8 PM imports" />
          <StatLine label="Devices with alerts" value={String(s?.devices.length ?? 0)} />
        </div>
        <p className="muted small" style={{ marginTop: 8 }}>{s?.laptop_note ?? "Alerts are sent by Kosh on your laptop, so they arrive only while it is on."} Each alert is sent once.</p>
        {!!s?.devices.length && (
          <ul className="alert-history" style={{ marginTop: 8 }}>
            {s.devices.map((d) => (
              <li key={d.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
                <span>
                  <strong>{d.device_name || "Device"}{mine?.endsWith(d.endpoint_tail) ? " (this one)" : ""}</strong>
                  <span className="muted small">via {d.service}{d.last_sent_at ? ` · last alert ${d.last_sent_at.replace("T", " ")}` : ""}{d.last_error ? ` · ${d.last_error}` : ""}</span>
                </span>
                <button className="btn ghost sm" onClick={() => removeDevice(d.id)}>Remove</button>
              </li>
            ))}
          </ul>
        )}
      </ChartCard>

      <ChartCard title="What to alert me about" subtitle="Applies to every device with alerts on">
        {s && (
          <div className="pref-list">
            {ALERTS.map((a) => (
              <label key={a.key} className="pref-toggle">
                <span>
                  <strong>{a.label}</strong>
                  <span className="muted small">{a.note(s.settings)}</span>
                </span>
                <input type="checkbox" role="switch" checked={!!s.settings[a.key]} onChange={(e) => save({ [a.key]: e.target.checked })} />
                <i aria-hidden />
              </label>
            ))}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 10, marginTop: 10 }}>
              <label className="field">
                <span className="small muted">Days before a due date</span>
                <select className="input" value={s.settings.days_before} onChange={(e) => save({ days_before: Number(e.target.value) })}>
                  {[1, 2, 3, 5, 7].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="small muted">Big spend from (₹)</span>
                <input className="input num" type="number" inputMode="numeric" min={1} defaultValue={s.settings.big_spend_min}
                  onBlur={(e) => Number(e.target.value) > 0 && Number(e.target.value) !== s.settings.big_spend_min && save({ big_spend_min: Number(e.target.value) })} />
              </label>
              <label className="field">
                <span className="small muted">Budget warning at</span>
                <select className="input" value={s.settings.budget_pct} onChange={(e) => save({ budget_pct: Number(e.target.value) })}>
                  {[70, 75, 80, 85, 90].map((n) => <option key={n} value={n}>{n}%</option>)}
                </select>
              </label>
            </div>
          </div>
        )}
      </ChartCard>

      <ChartCard title="Due now" subtitle="What today's check finds, with your current switches">
        {preview.data && preview.data.length === 0 && <p className="muted small">Nothing due in the next {s?.settings.days_before ?? 3} days, no big spends and no budgets near their limit.</p>}
        <ul className="alert-history">
          {(preview.data ?? []).slice(0, 8).map((a) => (
            <li key={a.key}>
              <strong>{a.title}{a.already_sent && <span className="alert-preview-tag">sent</span>}</strong>
              <span className="muted small">{a.body}</span>
            </li>
          ))}
        </ul>
        <p className="muted small" style={{ marginTop: 8 }}>See everything on <Link href="/obligations/">Upcoming obligations</Link>.</p>
      </ChartCard>

      <ChartCard title="Recent alerts" subtitle="The last alerts Kosh sent">
        {s && s.history.length === 0 && <p className="muted small">No alerts sent yet.</p>}
        <ul className="alert-history">
          {(s?.history ?? []).map((h, i) => (
            <li key={i}>
              <strong>{h.title}</strong>
              <span className="muted small">{h.body} · {h.at.replace("T", " ")}</span>
            </li>
          ))}
        </ul>
      </ChartCard>
    </div>
  );
}
