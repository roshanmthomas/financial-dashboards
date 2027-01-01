"use client";
/**
 * v29.22 settings tabs on Data, Import & Settings: Preferences, Security,
 * Integrations, Financial settings and Notifications. Display preferences
 * never change a financial figure; financial settings reuse the existing
 * settings endpoints (salary, tax profile, assistant).
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { Bot, CheckCircle2, Download, KeyRound, Mail, MonitorSmartphone, Network, ShieldCheck, Smartphone, XCircle } from "lucide-react";
import { ChartCard, StatLine, StatusBadge } from "@/components/ui";
import { SalaryCard } from "@/components/SalaryCard";
import { useApi } from "@/lib/api";
import { fmtDate } from "@/lib/format";
import { THEMES, UNIVERSES, usePrefs, type Prefs } from "@/lib/prefs";
import { sceneUrl } from "@/components/anime/Anime";
import { IosInstallSteps, PhoneAlertsPanel, useDeviceEnv } from "@/components/settings/PhoneAlerts";

function Toggle({ label, note, checked, onChange, disabled }: { label: string; note?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={`pref-toggle ${disabled ? "disabled" : ""}`}>
      <span>
        <strong>{label}</strong>
        {note && <span className="muted small">{note}</span>}
      </span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <i aria-hidden />
    </label>
  );
}

function Slider({ label, value, onChange, disabled }: { label: string; value: number; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <label className={`pref-slider ${disabled ? "disabled" : ""}`}>
      <span>
        <strong>{label}</strong> <span className="muted small num">{value}%</span>
      </span>
      <input type="range" min={0} max={100} step={5} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export function PreferencesPanel() {
  const [p, update] = usePrefs();
  const artPossible = p.theme === "anime" || p.art_everywhere;
  return (
    <div className="grid g-main">
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--gap)" }}>
        <ChartCard title="Theme" subtitle="How Kosh looks on this and every other device you sign in from. Themes never change a number.">
          <div className="theme-grid" role="radiogroup" aria-label="Theme">
            {THEMES.map((t) => (
              <button key={t.value} role="radio" aria-checked={p.theme === t.value} className={`theme-card ${p.theme === t.value ? "on" : ""}`} onClick={() => update({ theme: t.value })}>
                <span className="theme-preview" data-preview={t.value} aria-hidden>
                  <i style={{ background: t.swatch[1] }} />
                  <b style={{ background: t.swatch[0] }}>
                    <em style={{ background: t.swatch[2] }} />
                    <em style={{ background: t.swatch[3] }} />
                  </b>
                </span>
                <strong>{t.label}</strong>
                <span className="muted small">{t.note}</span>
                {p.theme === t.value && <CheckCircle2 size={16} className="theme-check" />}
              </button>
            ))}
          </div>
        </ChartCard>
        <ChartCard
          title="Anime universe"
          subtitle="Optional artwork behind page headers. All scenes are original anime-style illustrations; they never cover figures, tables or charts."
        >
          <div className="universe-grid" role="radiogroup" aria-label="Anime universe">
            {[{ value: "auto", label: "Combined universe", mood: "Each module gets its own scene" }, ...UNIVERSES, { value: "none", label: "No anime", mood: "Artwork off everywhere" }].map((u) => (
              <button
                key={u.value}
                role="radio"
                aria-checked={p.universe === u.value}
                className={`universe-card ${p.universe === u.value ? "on" : ""}`}
                onClick={() => update({ universe: u.value as Prefs["universe"] })}
              >
                <span
                  className="universe-thumb"
                  style={u.value === "auto" ? { backgroundImage: `url(${sceneUrl("shinobi")}), url(${sceneUrl("voyage")})`, backgroundSize: "50% 100%, 50% 100%", backgroundPosition: "left, right", backgroundRepeat: "no-repeat" } : u.value === "none" ? undefined : { backgroundImage: `url(${sceneUrl(u.value)})` }}
                  aria-hidden
                />
                <strong>{u.label}</strong>
                <span className="muted small">{u.mood}</span>
              </button>
            ))}
          </div>
          {!artPossible && p.universe !== "none" && (
            <p className="muted small" style={{ marginTop: 10 }}>
              Artwork shows in the <b>Anime Universe</b> theme. Turn on “Artwork in every theme” to see it with {THEMES.find((t) => t.value === p.theme)?.label} too.
            </p>
          )}
        </ChartCard>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--gap)" }}>
        <ChartCard title="Artwork & motion" subtitle="Fine-tune the visual layer">
          <div className="pref-list">
            <Toggle label="Artwork in every theme" note="Show the anime scenes with Private Wealth, Midnight and Minimal too" checked={p.art_everywhere} onChange={(v) => update({ art_everywhere: v })} />
            <Toggle label="Character artwork" note="Original silhouettes beside the scenery" checked={p.characters} onChange={(v) => update({ characters: v })} disabled={!artPossible} />
            <Slider label="Artwork intensity" value={p.art_intensity} onChange={(v) => update({ art_intensity: v })} disabled={!artPossible} />
            <Slider label="Artwork intensity on phones" value={p.mobile_art_intensity} onChange={(v) => update({ mobile_art_intensity: v })} disabled={!artPossible} />
            <Toggle label="Ambient effects" note="Slow drifting petals, sparks or embers" checked={p.animate} onChange={(v) => update({ animate: v })} disabled={!artPossible} />
            <Toggle label="Parallax" note="Background moves gently as you scroll" checked={p.parallax} onChange={(v) => update({ parallax: v })} disabled={!artPossible} />
            <Toggle label="Reduce motion" note="Turns off count-ups, chart draw-ins and transitions (Kosh also follows your device setting)" checked={p.reduce_motion} onChange={(v) => update({ reduce_motion: v })} />
          </div>
        </ChartCard>
        <ChartCard title="Display" subtitle="Layout preferences">
          <div className="pref-list">
            <Toggle label="Compact density" note="Tighter cards and table rows" checked={p.density === "compact"} onChange={(v) => update({ density: v ? "compact" : "comfortable" })} />
            <StatLine label="Currency" value={<span>Indian rupee (₹), lakh/crore grouping</span>} />
            <StatLine label="Cards / Table view" value={<span className="muted small">Remembered per page with the switch on each page</span>} />
            <StatLine label="Sidebar" value={<span className="muted small">Collapse with the button at the bottom of the sidebar; groups fold with their headings</span>} />
          </div>
        </ChartCard>
      </div>
    </div>
  );
}

export function NotificationsPanel() {
  const [p, update] = usePrefs();
  return (
    <>
    <PhoneAlertsPanel />
    <div className="grid g-2" style={{ marginTop: "var(--gap)" }}>
      <ChartCard title="In-app reminders" subtitle="What the bell in the header counts. Phone alerts are set above.">
        <div className="pref-list">
          <Toggle label="Upcoming obligations" note="SIPs, RDs, bills, repayments and netting due in 7 days" checked={p.notify_obligations} onChange={(v) => update({ notify_obligations: v })} />
          <Toggle label="Insurance premiums" checked={p.notify_premiums} onChange={(v) => update({ notify_premiums: v })} />
          <Toggle label="Loan and card EMIs" checked={p.notify_emis} onChange={(v) => update({ notify_emis: v })} />
          <Toggle label="Credit card due dates" checked={p.notify_cards} onChange={(v) => update({ notify_cards: v })} />
          <Toggle label="Data quality warnings" note="Shown on Reports & Audit; they are never hidden there" checked={p.notify_quality} onChange={(v) => update({ notify_quality: v })} />
        </div>
      </ChartCard>
      <ChartCard title="Where reminders appear" subtitle="Turning a reminder off only quiets the bell">
        <div className="stat-list">
          <StatLine label="Bell (header)" value="Next 7 days" />
          <StatLine label="Upcoming Obligations page" value="Everything, always" />
          <StatLine label="Overview" value="Next 45 days" />
        </div>
        <p className="muted small" style={{ marginTop: 10 }}>Overdue items always show on the Obligations page whatever you choose here.</p>
      </ChartCard>
    </div>
    </>
  );
}

export function SecurityPanel() {
  const auth = useApi<{ auth_enabled: boolean; signed_in: boolean }>("/api/auth/status");
  const on = auth.data?.auth_enabled;
  return (
    <div className="grid g-2">
      <ChartCard title="Sign-in" subtitle="Password protection for the Kosh web app">
        <div className="stat-list">
          <StatLine label="Password protection" value={auth.data ? <StatusBadge tone={on ? "positive" : "warning"} label={on ? "On" : "Off"} /> : "—"} />
          <StatLine label="Session" value={on ? "Signed, HttpOnly cookie (HMAC)" : "Not needed while protection is off"} />
          <StatLine label="Wrong-password limit" value="Pauses sign-in for 15 minutes after repeated tries" />
          <StatLine label="This browser" value={auth.data?.signed_in ? "Signed in" : "Signed out"} />
        </div>
        <div className="security-steps">
          <KeyRound size={16} aria-hidden />
          <p className="small" style={{ margin: 0 }}>
            The password is set in <code>kosh.env</code> on the laptop (<code>MYFINANCE_PASSWORD</code>), never in the browser. To change it, run <code>scripts\windows\setup_laptop.bat</code> again or edit the file, then restart Kosh. Changing it signs out every device.
          </p>
        </div>
      </ChartCard>
      <ChartCard title="Security status" subtitle="How your data is kept private">
        <ul className="security-list">
          <li><ShieldCheck size={15} /> Data lives only in <code>finance.db</code> on your laptop</li>
          <li><Network size={15} /> Phone access through Tailscale Serve: private to your devices, never the open internet</li>
          <li><MonitorSmartphone size={15} /> The offline app shell caches pages only; financial API responses are never cached</li>
          <li><Bot size={15} /> Ask Kosh uses read-only tools and cannot change any record</li>
          <li><Mail size={15} /> Gmail is read with IMAP in read-only mode; emails are never changed or marked read</li>
        </ul>
      </ChartCard>
    </div>
  );
}

type MailStatus = { configured: boolean; disabled: boolean; address: string | null; times: string[]; timezone: string; next_run: string | null; last_success: string | null; last_error: string | null; waiting_for_you: number };
type AiStatus = { provider: string; ollama_model?: string; claude_model?: string; private: boolean; ready: boolean; message?: string };

function useInstallPrompt() {
  const [evt, setEvt] = useState<(Event & { prompt: () => Promise<void> }) | null>(null);
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const on = (e: Event) => {
      e.preventDefault();
      setEvt(e as Event & { prompt: () => Promise<void> });
    };
    window.addEventListener("beforeinstallprompt", on);
    setInstalled(window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
    return () => window.removeEventListener("beforeinstallprompt", on);
  }, []);
  return { evt, installed };
}

export function IntegrationsPanel() {
  const mail = useApi<MailStatus>("/api/inbox/status");
  const ai = useApi<AiStatus>("/api/assistant/status");
  const { evt, installed } = useInstallPrompt();
  const env = useDeviceEnv();
  const Ok = ({ ok }: { ok: boolean | undefined }) => (ok ? <CheckCircle2 size={16} className="pos" /> : <XCircle size={16} className="muted" />);
  return (
    <div className="grid g-2">
      <ChartCard title="Gmail alerts (IMAP, read-only)" subtitle="Reads bank and card alert emails at 8 AM, 1 PM and 8 PM India time" action={<Ok ok={mail.data?.configured && !mail.data?.disabled} />}>
        <div className="stat-list">
          <StatLine label="Status" value={mail.data ? (mail.data.configured ? (mail.data.disabled ? "Paused" : "Connected") : "Not set up") : "—"} />
          <StatLine label="Mailbox" value={mail.data?.address ? mail.data.address.replace(/^(.{2}).*(@.*)$/, "$1…$2") : "—"} />
          <StatLine label="Schedule" value={mail.data ? `${mail.data.times.join(", ")} (${mail.data.timezone})` : "—"} />
          <StatLine label="Last successful check" value={mail.data?.last_success ? fmtDate(mail.data.last_success.slice(0, 10)) : "Never"} />
          <StatLine label="Waiting for you" value={mail.data ? <Link href="/inbox">{mail.data.waiting_for_you} in Email Inbox</Link> : "—"} />
        </div>
        {!mail.data?.configured && <p className="muted small" style={{ marginTop: 8 }}>Run <code>scripts\windows\setup_gmail.bat</code> on the laptop to connect (app password stays in kosh.env).</p>}
      </ChartCard>
      <ChartCard title="Ask Kosh model" subtitle="Local Ollama by default; Claude is optional" action={<Ok ok={ai.data?.ready} />}>
        <div className="stat-list">
          <StatLine label="Provider" value={ai.data ? (ai.data.provider === "off" ? "Off" : ai.data.provider === "claude" ? "Claude (online)" : "Ollama (on this laptop)") : "—"} />
          <StatLine label="Model" value={ai.data ? (ai.data.provider === "claude" ? ai.data.claude_model : ai.data.ollama_model) ?? "—" : "—"} />
          <StatLine label="Privacy" value={ai.data ? (ai.data.private ? "Private: nothing leaves the laptop" : "Questions and figures go to the online model") : "—"} />
        </div>
        {ai.data && !ai.data.ready && ai.data.message && <p className="muted small" style={{ marginTop: 8 }}>{ai.data.message}</p>}
        <Link href="/ask" className="btn sm" style={{ marginTop: 10 }}>Change in Ask Kosh</Link>
      </ChartCard>
      <ChartCard title="Tailscale (phone access)" subtitle="Your private network link to the laptop">
        <div className="stat-list">
          <StatLine label="How it works" value="tailscale serve --bg 8000" />
          <StatLine label="Exposure" value="Only devices signed in to your tailnet" />
          <StatLine label="This connection" value={typeof window !== "undefined" ? (window.location.hostname.endsWith(".ts.net") ? "Via Tailscale" : window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1" ? "On the laptop itself" : window.location.hostname) : "—"} />
        </div>
        <p className="muted small" style={{ marginTop: 8 }}>Setup: docs/LAPTOP_SETUP.md. Never use Tailscale Funnel: it would open Kosh to the internet.</p>
      </ChartCard>
      <ChartCard title="Install as an app (PWA)" subtitle="Home-screen icon, full screen, quick-add shortcut">
        <div className="stat-list">
          <StatLine label="This device" value={installed ? "Installed" : "Running in the browser"} />
        </div>
        {evt && !installed ? (
          <button className="btn primary sm" style={{ marginTop: 10 }} onClick={() => evt.prompt()}>
            <Download size={14} /> Install Kosh
          </button>
        ) : env?.ios && !installed ? (
          <div style={{ marginTop: 10 }}><IosInstallSteps compact /></div>
        ) : (
          <p className="muted small" style={{ marginTop: 10 }}>
            <Smartphone size={13} style={{ verticalAlign: -2 }} /> On iPhone: open Kosh in Safari, tap Share, then “Add to Home Screen”. Then turn on alerts in Settings → Notifications.
          </p>
        )}
      </ChartCard>
    </div>
  );
}

export function FinancialSettingsPanel() {
  return (
    <div className="grid g-main">
      <SalaryCard />
      <ChartCard title="Other financial settings" subtitle="Each one lives next to the page it affects">
        <div className="stat-list">
          <StatLine label="Tax profile & regime" value={<Link href="/tax">Tax</Link>} />
          <StatLine label="Spend buckets (needs / wants)" value={<Link href="/money-flow">Where Money Went</Link>} />
          <StatLine label="Budgets & goals" value={<><Link href="/budgets">Budgets</Link> · <Link href="/goals">Goals</Link></>} />
          <StatLine label="Allocation targets" value={<Link href="/allocation">Investment Allocation</Link>} />
          <StatLine label="Assistant model" value={<Link href="/ask">Ask Kosh</Link>} />
          <StatLine label="Categories & shop rules" value={<span className="muted small">Categories tab on this page</span>} />
        </div>
      </ChartCard>
    </div>
  );
}
