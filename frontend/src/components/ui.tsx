"use client";
import { Explain, type Breakdown } from "./Explain";
import type { LucideIcon } from "lucide-react";
import { AlertTriangle, ArrowDownRight, ArrowUpRight, CheckCircle2, ChevronDown, Info, Inbox, Minus, Search, XCircle } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { fmtMonth, inr, inrCompact, inrSigned, isNum, pctSigned, type Maybe } from "@/lib/format";
import type { Comparison } from "@/lib/types";
import { CountUp, SlideIndicator, useActiveIndicator } from "@/lib/motion";
import { usePathname } from "next/navigation";
import { MONTH_PAGES, groupFor, pageFor } from "@/lib/nav";
import { useGlobalMonth } from "@/lib/month";
import { AnimeHero } from "./anime/Anime";
import { CinemaButton } from "./cinema/CinemaButton";
import { FILMS } from "@/lib/films";

/* ------------------------------------------------------------- PageHeader */
/**
 * v29.22 page hero: group eyebrow with the page icon, serif title, one-line
 * description and actions. Private/Midnight/Minimal draw a quiet champagne
 * contour; the Anime theme draws the page's (original) universe artwork.
 */
export function PageHeader({ title, description, actions, eyebrow }: { title: string; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  const pathname = usePathname() || "/";
  const page = pageFor(pathname);
  const Icon = page.icon;
  const [month] = useGlobalMonth();
  const monthPage = MONTH_PAGES.has(pathname.replace(/\/$/, "") || "/");
  const film = !!FILMS[pathname.replace(/\/$/, "") || "/"];
  return (
    <div className="page-head page-hero">
      <PageContours />
      <AnimeHero />
      <div className="page-hero-text">
        <div className="page-eyebrow">
          <span className="page-eyebrow-icon" aria-hidden><Icon size={13} /></span>
          {eyebrow ?? (groupFor(pathname) === page.label ? page.label : <>{groupFor(pathname)} · {page.label}</>)}
          {monthPage && <span className="page-month-chip" key={month}>{fmtMonth(month, true)}</span>}
        </div>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {(actions || film) && (
        <div className="page-actions">
          {film && <CinemaButton />}
          {actions}
        </div>
      )}
    </div>
  );
}

function PageContours() {
  return (
    <svg className="page-contours" viewBox="0 0 420 140" preserveAspectRatio="xMaxYMid slice" aria-hidden>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <path key={i} d={`M0 ${118 - i * 14} C 90 ${96 - i * 16}, 170 ${130 - i * 12}, 260 ${92 - i * 14} S 380 ${70 - i * 10}, 420 ${60 - i * 9}`} fill="none" stroke="currentColor" strokeWidth="1" opacity={0.55 - i * 0.07} />
      ))}
      <circle cx="352" cy="38" r="16" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.45" />
    </svg>
  );
}

export function SectionTitle({ title, action, eyebrow }: { title: string; action?: ReactNode; eyebrow?: string }) {
  return (
    <div className="section-title">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h3>{title}</h3>
      </div>
      {action}
    </div>
  );
}

/* --------------------------------------------------------- CurrencyDisplay */
export function CurrencyDisplay({
  value,
  compact,
  signed,
  colored,
  decimals,
  className = "",
}: {
  value: Maybe;
  compact?: boolean;
  signed?: boolean;
  colored?: boolean;
  decimals?: boolean;
  className?: string;
}) {
  const text = signed ? inrSigned(value) : compact ? inrCompact(value) : inr(value, { decimals });
  const tone = colored && isNum(value) ? (value > 0.5 ? "pos" : value < -0.5 ? "neg" : "") : "";
  return (
    <span className={`num ${tone} ${className}`} title={isNum(value) ? inr(value, { decimals: true }) : undefined}>
      {text}
    </span>
  );
}

/* --------------------------------------------------------- TrendIndicator */
export function TrendIndicator({
  comparison,
  lowerIsBetter,
  showAmount,
}: {
  comparison: Comparison;
  lowerIsBetter?: boolean;
  showAmount?: boolean;
}) {
  if (!comparison) return null;
  const { change, change_pct } = comparison;
  const dir = Math.abs(change) < 0.5 ? "flat" : change > 0 ? "rise" : "fall";
  const good = dir === "flat" ? "flat" : (dir === "rise") !== !!lowerIsBetter ? "up" : "down";
  const Icon = dir === "flat" ? Minus : dir === "rise" ? ArrowUpRight : ArrowDownRight;
  const label = isNum(change_pct) ? pctSigned(change_pct) : inrSigned(change);
  return (
    <span className={`trend ${good}`} title={`Change: ${inrSigned(change)}`}>
      <Icon size={13} aria-hidden />
      {label}
      {showAmount && isNum(change_pct) && <span style={{ fontWeight: 500, opacity: 0.85 }}>&nbsp;({inrSigned(change)})</span>}
    </span>
  );
}

/* --------------------------------------------------------------- Sparkline */
export function Sparkline({ points, color = "var(--teal)", width = 92, height = 28 }: { points: number[]; color?: string; width?: number; height?: number }) {
  if (!points || points.length < 2) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const step = width / (points.length - 1);
  const d = points.map((p, i) => `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)},${(height - 3 - ((p - min) / span) * (height - 6)).toFixed(1)}`).join(" ");
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden style={{ flexShrink: 0 }}>
      <path className="spark-path" pathLength={1} d={d} fill="none" stroke={color} strokeWidth={1.7} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/* ----------------------------------------------------------------- KPICard */
export function KPICard({
  title,
  value,
  icon: Icon,
  tone = "navy",
  comparison,
  lowerIsBetter,
  spark,
  note,
  loading,
  valueText,
  accent,
  breakdown,
}: {
  breakdown?: Breakdown | null;
  title: string;
  value: Maybe;
  icon: LucideIcon;
  tone?: "navy" | "teal" | "gold" | "neg" | "plum";
  /** Coloured top edge for the card. */
  accent?: "navy" | "teal" | "gold" | "plum";
  comparison?: Comparison;
  lowerIsBetter?: boolean;
  spark?: number[] | null;
  note?: ReactNode;
  loading?: boolean;
  valueText?: string;
}) {
  return (
    <div className={`card kpi ${accent ? `accent-${accent}` : ""}`}>
      <div className="kpi-top">
        <span className="kpi-label">{title}{breakdown && <span className="ex-hint" aria-hidden>i</span>}</span>
        <span className={`kpi-icon ${tone === "navy" ? "" : tone}`}>
          <Icon size={16} aria-hidden />
        </span>
      </div>
      {loading ? (
        <div className="skeleton" style={{ height: 28, width: "70%" }} />
      ) : (
        <Explain block breakdown={breakdown ?? (note ? { title, lines: [], foot: note } : null)}>
          <div className="kpi-value num">
            <CountUp>{valueText ?? inr(value)}</CountUp>
          </div>
        </Explain>
      )}
      <div className="kpi-foot">
        <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0 }}>
          {comparison ? <TrendIndicator comparison={comparison} lowerIsBetter={lowerIsBetter} /> : null}
          {note && <span className="kpi-note">{note}</span>}
        </div>
        {spark && spark.length >= 2 && (
          <Sparkline points={spark} color={lowerIsBetter ? "var(--gold)" : "var(--teal)"} />
        )}
      </div>
    </div>
  );
}

export function MiniKPI({ label, value, sub, icon: Icon, breakdown }: { label: string; value: ReactNode; sub?: ReactNode; icon?: LucideIcon; breakdown?: Breakdown | null }) {
  return (
    <div className="card mini-kpi">
      <div className="label">
        {Icon && <Icon size={13} aria-hidden />}
        {label}
        {breakdown && <span className="ex-hint" aria-hidden>i</span>}
      </div>
      <Explain block breakdown={breakdown ?? (sub ? { title: label, lines: [], foot: sub } : null)}>
        <div className="value num">
          <CountUp>{value}</CountUp>
        </div>
      </Explain>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

/* --------------------------------------------------------------- ChartCard */
export function ChartCard({
  title,
  subtitle,
  action,
  children,
  footer,
  className = "",
}: {
  title: string;
  subtitle?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`card ${className}`}>
      <div className="card-head">
        <div style={{ minWidth: 0 }}>
          <h3>{title}</h3>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {action}
      </div>
      <div className="card-body">{children}</div>
      {footer && <div className="card-foot">{footer}</div>}
    </section>
  );
}

/* ------------------------------------------------------------- StatusBadge */
const STATUS_TONE: Record<string, string> = {
  paid: "positive",
  cleared: "positive",
  active: "positive",
  healthy: "positive",
  success: "positive",
  pending: "warning",
  due_soon: "warning",
  due_today: "warning",
  elevated: "warning",
  estimated: "warning",
  warning: "warning",
  overdue: "negative",
  reversed: "negative",
  lapsed: "negative",
  high: "negative",
  error: "negative",
  failed: "negative",
  upcoming: "info",
  info: "info",
  closed: "navy",
  matured: "navy",
  surrendered: "navy",
};

export function StatusBadge({ status, label, tone }: { status?: string; label?: string; tone?: string }) {
  const t = tone ?? (status ? STATUS_TONE[status] : undefined) ?? "";
  const text = label ?? (status ? status.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : "");
  return <span className={`badge ${t}`}>{text}</span>;
}

/* -------------------------------------------------------------- EmptyState */
export function EmptyState({
  title,
  description,
  icon: Icon = Inbox,
  action,
  compact,
}: {
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div className="empty" style={compact ? { minHeight: 0, padding: "18px 12px" } : undefined}>
      <div className="empty-icon">
        <Icon size={20} aria-hidden />
      </div>
      <h4>{title}</h4>
      {description && <p>{description}</p>}
      {action && <div style={{ marginTop: 6 }}>{action}</div>}
    </div>
  );
}

/* ------------------------------------------------------------ LoadingState */
export function LoadingState({ height = 220, rows }: { height?: number; rows?: number }) {
  if (rows) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "6px 0" }} aria-busy="true" aria-label="Loading">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="skeleton" style={{ height: 16, width: `${90 - (i % 3) * 15}%` }} />
        ))}
      </div>
    );
  }
  return <div className="skeleton" style={{ height, width: "100%" }} aria-busy="true" aria-label="Loading" />;
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="alert error" role="alert">
      <XCircle size={16} aria-hidden />
      <div style={{ flex: 1 }}>
        {message}
        {onRetry && (
          <>
            {" "}
            <button className="link-btn" onClick={onRetry}>
              Retry
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export function Alert({ tone = "info", children }: { tone?: "info" | "warning" | "error" | "success"; children: ReactNode }) {
  const Icon = tone === "warning" ? AlertTriangle : tone === "error" ? XCircle : tone === "success" ? CheckCircle2 : Info;
  return (
    <div className={`alert ${tone}`}>
      <Icon size={16} aria-hidden />
      <div>{children}</div>
    </div>
  );
}

/* ------------------------------------------------------- ProgressIndicator */
export function ProgressIndicator({ value, tone, label }: { value: Maybe; tone?: "teal" | "gold" | "warning" | "negative" | "navy"; label?: string }) {
  const v = isNum(value) ? Math.max(0, Math.min(100, value)) : 0;
  return (
    <div className={`progress ${tone && tone !== "teal" ? tone : ""}`} role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div style={{ width: `${v}%` }} />
    </div>
  );
}

/* ------------------------------------------------------------- SearchInput */
export function SearchInput({ value, onChange, placeholder = "Search…" }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="search-input">
      <Search size={15} aria-hidden />
      <input className="input" type="search" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} aria-label={placeholder} />
    </div>
  );
}

/* --------------------------------------------------------- DateRangePicker */
export type DateRange = { from: string; to: string };
export function DateRangePicker({ value, onChange }: { value: DateRange; onChange: (v: DateRange) => void }) {
  const preset = (months: number | "ytd" | "all") => {
    const now = new Date();
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (months === "all") return onChange({ from: "", to: "" });
    if (months === "ytd") return onChange({ from: `${now.getFullYear()}-01-01`, to: "" });
    const start = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1);
    onChange({ from: iso(start), to: "" });
  };
  return (
    <div className="date-range">
      <input className="input" type="date" value={value.from} onChange={(e) => onChange({ ...value, from: e.target.value })} aria-label="From date" />
      <span className="muted small">to</span>
      <input className="input" type="date" value={value.to} onChange={(e) => onChange({ ...value, to: e.target.value })} aria-label="To date" />
      <div className="seg" role="group" aria-label="Date presets">
        <button type="button" onClick={() => preset(1)}>This month</button>
        <button type="button" onClick={() => preset(3)}>3M</button>
        <button type="button" onClick={() => preset("ytd")}>YTD</button>
        <button type="button" onClick={() => preset("all")}>All</button>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- FilterBar */
export function FilterBar({ children }: { children: ReactNode }) {
  return <div className="filter-bar">{children}</div>;
}

/* -------------------------------------------------------------------- Tabs */
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const [ref, box] = useActiveIndicator<HTMLDivElement>(value);
  return (
    <div className="tabs has-ind" role="tablist" ref={ref}>
      <SlideIndicator box={box} className="ind-line" />
      {tabs.map((t) => (
        <button key={t.value} role="tab" aria-selected={t.value === value} className={t.value === value ? "on" : ""} onClick={() => onChange(t.value)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

/**
 * v29.28: the open tab lives in the address (?tab=...), so links can point at a
 * tab and Back returns to it. Unknown values fall back to the first tab.
 */
export function useTab<T extends string>(values: readonly T[]): [T, (v: T) => void] {
  const [tab, setLocal] = useState<T>(values[0]);
  useEffect(() => {
    const read = () => {
      const t = new URLSearchParams(window.location.search).get("tab") as T | null;
      setLocal(t && values.includes(t) ? t : values[0]);
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const set = useCallback((v: T) => {
    setLocal(v);
    const u = new URL(window.location.href);
    if (v === values[0]) u.searchParams.delete("tab");
    else u.searchParams.set("tab", v);
    window.history.replaceState(window.history.state, "", u);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [tab, set];
}

/** v29.28: detail most visits don't need, one tap away. The content mounts when opened. */
export function More({ title, hint, children, id }: { title: string; hint?: ReactNode; children: ReactNode; id?: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (id && window.location.hash === `#${id}`) setOpen(true);
  }, [id]);
  return (
    <section className={`more section ${open ? "open" : ""}`} id={id}>
      <button type="button" className="more-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span><b>{title}</b>{hint && <small>{hint}</small>}</span>
        <span className="more-cta">{open ? "Hide" : "Show"}<ChevronDown size={16} aria-hidden /></span>
      </button>
      {open && <div className="more-body">{children}</div>}
    </section>
  );
}

export function Segmented<T extends string | number>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  const [ref, box] = useActiveIndicator<HTMLDivElement>(value);
  return (
    <div className="seg has-ind" role="group" ref={ref}>
      <SlideIndicator box={box} className="ind-pill" />
      {options.map((o) => (
        <button key={String(o.value)} type="button" className={o.value === value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function StatLine({ label, value, total, sub }: { label: ReactNode; value: ReactNode; total?: boolean; sub?: ReactNode }) {
  return (
    <div className={`stat-line ${total ? "total" : ""}`}>
      <span>
        {label}
        {sub && <span className="muted small"> · {sub}</span>}
      </span>
      <span className="num">{value}</span>
    </div>
  );
}
