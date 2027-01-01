"use client";
/**
 * v29.4 visual summaries: small, dependency-free building blocks that turn
 * lists into something you can read at a glance. Every component draws only
 * the numbers it is given (no estimates), labels values in text (never colour
 * alone) and animates with CSS so prefers-reduced-motion switches it off.
 */
import { Explain, type Breakdown } from "./Explain";
import type { LucideIcon } from "lucide-react";
import { LayoutGrid, Table2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { inr, isNum, parseISO, pct, type Maybe } from "@/lib/format";
import { CountUp, SlideIndicator, useActiveIndicator } from "@/lib/motion";

export type Tone = "teal" | "olive" | "ink" | "ochre" | "neg" | "warn" | "plum" | "slate";

/* ---------------------------------------------------------------- StatTile */
/** Premium KPI tile: icon chip, label, counted-up value, note and an optional meter or ring. */
export function StatTile({
  label,
  value,
  icon: Icon,
  tone = "teal",
  sub,
  meter,
  ring,
  badge,
  breakdown,
}: {
  label: string;
  value: ReactNode;
  icon: LucideIcon;
  tone?: Tone;
  sub?: ReactNode;
  /** v29.18: hover / tap shows how the figure adds up. */
  breakdown?: Breakdown | null;
  /** 0–100 bar under the value. */
  meter?: { value: Maybe; tone?: Tone; label: string; markers?: number[] };
  /** Small ring at the right, 0–100. */
  ring?: { value: Maybe; tone?: Tone; label: string };
  badge?: ReactNode;
}) {
  return (
    <div className={`card stat-tile t-${tone}`}>
      <div className="st-top">
        <span className="st-icon">
          <Icon size={16} aria-hidden />
        </span>
        <span className="st-label">{label}{breakdown && <span className="ex-hint" aria-hidden>i</span>}</span>
        {badge}
      </div>
      <div className="st-body">
        <div style={{ minWidth: 0, flex: 1 }}>
          <Explain block breakdown={breakdown ?? (sub ? { title: label, lines: [], foot: sub } : null)}>
            <div className="st-value num">{typeof value === "string" ? <CountUp>{value}</CountUp> : value}</div>
          </Explain>
          {sub && <div className="st-sub">{sub}</div>}
        </div>
        {ring && <Ring value={ring.value} tone={ring.tone ?? tone} size={52} stroke={6} label={ring.label} center={isNum(ring.value) ? `${Math.round(ring.value)}%` : "—"} />}
      </div>
      {meter && <Meter value={meter.value} tone={meter.tone ?? tone} label={meter.label} markers={meter.markers} />}
    </div>
  );
}

/* -------------------------------------------------------------------- Ring */
export function Ring({
  value,
  tone = "teal",
  size = 96,
  stroke = 9,
  label,
  center,
  caption,
}: {
  value: Maybe;
  tone?: Tone;
  size?: number;
  stroke?: number;
  label: string;
  center?: ReactNode;
  caption?: ReactNode;
}) {
  const v = isNum(value) ? Math.max(0, Math.min(100, value)) : 0;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className={`ring t-${tone}`} style={{ width: size, height: size }} role="img" aria-label={`${label}: ${isNum(value) ? pct(value, 0) : "no data"}`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        <circle className="ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none" />
        <circle
          className="ring-fill"
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${(v / 100) * c} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ ["--ring-c" as string]: `${c}` }}
        />
      </svg>
      <div className="ring-center">
        <span className="ring-v num" style={{ fontSize: Math.max(11, size * 0.2) }}>{center}</span>
        {caption && <span className="ring-cap">{caption}</span>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------- Meter */
export function Meter({ value, tone = "teal", label, markers }: { value: Maybe; tone?: Tone; label: string; markers?: number[] }) {
  const v = isNum(value) ? Math.max(0, Math.min(100, value)) : 0;
  return (
    <div className={`meter t-${tone}`} role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className="meter-fill" style={{ width: `${v}%` }} />
      {markers?.map((m) => <span key={m} className="meter-mark" style={{ left: `${m}%` }} title={`${m}%`} />)}
    </div>
  );
}

/* -------------------------------------------------------------- SegmentBar */
/** One horizontal bar split into labelled parts (2px gaps), with a legend underneath. */
export function SegmentBar({
  parts,
  format = (v: number) => inr(v),
  height = 12,
  legend = true,
}: {
  parts: { label: string; value: number; color: string; pattern?: boolean }[];
  format?: (v: number) => string;
  height?: number;
  legend?: boolean;
}) {
  const shown = parts.filter((p) => p.value > 0);
  const total = shown.reduce((s, p) => s + p.value, 0);
  if (!total) return null;
  return (
    <div>
      <div className="segbar" style={{ height }} role="img" aria-label={shown.map((p) => `${p.label} ${format(p.value)}`).join(", ")}>
        {shown.map((p) => (
          <span
            key={p.label}
            className={p.pattern ? "hatch" : ""}
            style={{ flexGrow: p.value, background: p.pattern ? undefined : p.color, color: p.color }}
            title={`${p.label}: ${format(p.value)} (${pct((p.value / total) * 100, 0)})`}
          />
        ))}
      </div>
      {legend && (
        <div className="segbar-legend">
          {shown.map((p) => (
            <span key={p.label}>
              <i className={p.pattern ? "hatch" : ""} style={{ background: p.pattern ? undefined : p.color, color: p.color }} />
              {p.label} <strong className="num">{format(p.value)}</strong>
              <span className="muted"> · {pct((p.value / total) * 100, 0)}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- RankBars */
/** Ranked horizontal bars with the label and value in text (HTML, so long names wrap nicely). */
export function RankBars({
  rows,
  format = (v: number) => inr(v),
  max,
  markers,
}: {
  rows: { key: string | number; label: ReactNode; sub?: ReactNode; value: number; color?: string; tone?: Tone; right?: ReactNode; pattern?: boolean }[];
  format?: (v: number) => string;
  /** Scale end; defaults to the largest value. */
  max?: number;
  /** Reference lines in the bar's own units (e.g. 30 and 50 for utilisation %). */
  markers?: { at: number; label: string }[];
}) {
  const top = max ?? Math.max(...rows.map((r) => r.value), 0);
  return (
    <div className="rankbars">
      {rows.map((r) => (
        <div className="rb-row" key={r.key}>
          <div className="rb-head">
            <span className="rb-label">
              {r.label}
              {r.sub && <span className="rb-sub">{r.sub}</span>}
            </span>
            <span className="rb-val num">{r.right ?? format(r.value)}</span>
          </div>
          <div className={`rb-track ${r.tone ? `t-${r.tone}` : ""}`}>
            <span
              className={`rb-fill ${r.pattern ? "hatch" : ""}`}
              style={{ width: `${top > 0 ? Math.max(0, Math.min(100, (r.value / top) * 100)) : 0}%`, background: r.pattern ? undefined : r.color, color: r.color }}
            />
            {markers?.map((m) => (
              <span key={m.at} className="rb-mark" style={{ left: `${top > 0 ? (m.at / top) * 100 : 0}%` }} title={m.label} />
            ))}
          </div>
        </div>
      ))}
      {markers && markers.length > 0 && (
        <div className="rb-marker-note">
          {markers.map((m) => (
            <span key={m.at}>
              <i /> {m.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/* ----------------------------------------------------------- DivergingBars */
/** Positive values grow right (teal), negative grow left (rose), from one centre line. */
export function DivergingBars({
  rows,
  posLabel,
  negLabel,
  zeroLabel = "Settled",
  lessIsGood = false,
  format = (v: number) => inr(v),
}: {
  rows: { key: string | number; label: ReactNode; value: number; sub?: ReactNode }[];
  posLabel: string;
  negLabel: string;
  /** Text shown for a value of zero. */
  zeroLabel?: string;
  /** Spending changes: an increase is the one to look at, so it takes the warning colour. */
  lessIsGood?: boolean;
  /** Formats the absolute value; the sign is added in front. */
  format?: (v: number) => string;
}) {
  const max = Math.max(...rows.map((r) => Math.abs(r.value)), 1);
  return (
    <div className={`divbars ${lessIsGood ? "less-good" : ""}`}>
      <div className="db-axis-labels">
        <span>← {negLabel}</span>
        <span>{posLabel} →</span>
      </div>
      {rows.map((r) => {
        const w = (Math.abs(r.value) / max) * 50;
        const pos = r.value >= 0;
        return (
          <div className="db-row" key={r.key}>
            <div className="db-label">
              {r.label}
              {r.sub && <span className="rb-sub">{r.sub}</span>}
            </div>
            <div className="db-track">
              <span className="db-mid" />
              {Math.abs(r.value) >= 0.5 && <span className={`db-fill ${pos ? "pos" : "neg"}`} style={pos ? { left: "50%", width: `${w}%` } : { right: "50%", width: `${w}%` }} />}
            </div>
            <div className={`db-val num ${Math.abs(r.value) < 0.5 ? "muted" : pos ? "pos" : "neg"}`}>{Math.abs(r.value) < 0.5 ? zeroLabel : `${pos ? "+" : "−"}${format(Math.abs(r.value))}`}</div>
          </div>
        );
      })}
    </div>
  );
}

/* ----------------------------------------------------------------- Agenda */
export type AgendaItem = { key: string; date: string; title: ReactNode; sub?: ReactNode; amount: number | null; tone?: "neg" | "warn" | "ok" | "muted"; tag?: ReactNode };

/** Upcoming dates as a vertical agenda with calendar chips and a countdown. */
export function Agenda({ items, empty }: { items: AgendaItem[]; empty?: ReactNode }) {
  if (!items.length) return <>{empty}</>;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return (
    <ol className="agenda">
      {items.map((it) => {
        const d = parseISO(it.date);
        const days = Math.round((d.getTime() - today.getTime()) / 86400000);
        const when = days < 0 ? `${-days}d overdue` : days === 0 ? "Today" : days === 1 ? "Tomorrow" : `in ${days} days`;
        const tone = it.tone ?? (days < 0 ? "neg" : days <= 7 ? "warn" : "ok");
        return (
          <li key={it.key} className={`ag-item ag-${tone}`}>
            <span className="ag-date" aria-hidden>
              <b>{d.getDate()}</b>
              <i>{d.toLocaleString("en-IN", { month: "short" })}</i>
            </span>
            <span className="ag-main">
              <span className="ag-title">{it.title}</span>
              {it.sub && <span className="ag-sub">{it.sub}</span>}
            </span>
            <span className="ag-right">
              <span className="num">{it.amount != null ? inr(it.amount) : "—"}</span>
              <span className={`ag-when ${tone}`}>{it.tag ?? when}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/* -------------------------------------------------------------- ViewToggle */
/** "Visual | Table" switch, remembered per page on this device. */
export function useViewMode(key: string, initial: "visual" | "table" = "visual") {
  const [mode, setMode] = useState<"visual" | "table">(initial);
  useEffect(() => {
    try {
      const v = localStorage.getItem(`kosh.view.${key}`);
      if (v === "visual" || v === "table") setMode(v);
    } catch {
      /* private mode */
    }
  }, [key]);
  const set = (v: "visual" | "table") => {
    setMode(v);
    try {
      localStorage.setItem(`kosh.view.${key}`, v);
    } catch {
      /* ignore */
    }
  };
  return [mode, set] as const;
}

export function ViewToggle({ value, onChange, visualLabel = "Cards" }: { value: "visual" | "table"; onChange: (v: "visual" | "table") => void; visualLabel?: string }) {
  const [ref, box] = useActiveIndicator<HTMLDivElement>(value);
  return (
    <div className="seg view-toggle has-ind" role="group" aria-label="View" ref={ref}>
      <SlideIndicator box={box} className="ind-pill" />
      <button type="button" className={value === "visual" ? "on" : ""} onClick={() => onChange("visual")} aria-pressed={value === "visual"}>
        <LayoutGrid size={13} aria-hidden /> {visualLabel}
      </button>
      <button type="button" className={value === "table" ? "on" : ""} onClick={() => onChange("table")} aria-pressed={value === "table"}>
        <Table2 size={13} aria-hidden /> Table
      </button>
    </div>
  );
}
