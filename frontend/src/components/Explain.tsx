"use client";
/**
 * v29.18: "How is this total made?" Hover (desktop) or tap (phone) any figure
 * that carries a breakdown to see the amounts that add up to it.
 *
 * Every line comes from the page's own API data: nothing is invented. The
 * popover is rendered in a portal with fixed positioning so cards with
 * overflow:hidden never clip it, flips above when there is no room below, and
 * animates in (scale + fade, lines staggered, bars growing to their share).
 */
import { type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { inr } from "@/lib/format";

export type BreakdownLine = {
  label: ReactNode;
  value: number | null | undefined;
  /** How the line combines into the total; "" = just listed. */
  op?: "+" | "−" | "×" | "÷" | "";
  note?: ReactNode;
  /** Show a percentage instead of rupees. */
  pct?: boolean;
  /** Show a plain number (count, days, units) instead of rupees. */
  plain?: boolean;
  tone?: "pos" | "neg" | "muted";
};

export type Breakdown = {
  title?: ReactNode;
  lines: BreakdownLine[];
  /** The result line under the rule. Omit for a plain list. */
  total?: { label: ReactNode; value: number | null | undefined; pct?: boolean; plain?: boolean };
  /** A one-line formula shown at the top, e.g. "Income − spends − commitments". */
  formula?: ReactNode;
  foot?: ReactNode;
  /** Hide the proportional bars (e.g. for rates or mixed units). */
  noBars?: boolean;
};

const num = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const fmt = (v: number | null | undefined, pct?: boolean, plain?: boolean) =>
  v == null || !Number.isFinite(v) ? "—" : pct ? `${v.toFixed(1)}%` : plain ? v.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : inr(v);

/** Drop empty lines; keep at most `max`, folding the rest into "Other". */
export function lines(rows: BreakdownLine[], max = 9): BreakdownLine[] {
  const kept = rows.filter((r) => r.value != null && Math.abs(num(r.value)) >= 0.5);
  if (kept.length <= max) return kept;
  const head = kept.slice(0, max - 1);
  const rest = kept.slice(max - 1);
  const op = rest[0].op;
  return [...head, { label: `${rest.length} more`, value: rest.reduce((s, r) => s + num(r.value), 0), op, tone: "muted" }];
}

export function Explain({
  breakdown,
  children,
  className,
  block,
}: {
  breakdown?: Breakdown | null;
  children: ReactNode;
  className?: string;
  /** Wrap as a block (whole tile) instead of inline text. */
  block?: boolean;
}) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; above: boolean } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const has = !!breakdown && (breakdown.lines.length > 0 || !!breakdown.foot || !!breakdown.formula);

  const place = useCallback(() => {
    const a = anchor.current;
    const p = pop.current;
    if (!a) return;
    const r = a.getBoundingClientRect();
    const w = p?.offsetWidth ?? 300;
    const h = p?.offsetHeight ?? 200;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const above = r.bottom + h + 12 > vh && r.top - h - 12 > 0;
    const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), vw - w - 8);
    const top = above ? r.top - h - 10 : r.bottom + 10;
    setPos({ top, left, above });
  }, []);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const close = () => {
      setOpen(false);
      setPinned(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (anchor.current?.contains(t) || pop.current?.contains(t)) return;
      close();
    };
    window.addEventListener("scroll", close, { passive: true, capture: true });
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("scroll", close, { capture: true });
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  if (!has) return <>{children}</>;

  // The Insurance page keeps its look: no breakdowns there.
  const off = () => !!anchor.current?.closest('[data-page="/insurance"]');
  const show = () => {
    if (off()) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(true), 120);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    if (!pinned) timer.current = window.setTimeout(() => setOpen(false), 140);
  };

  const b = breakdown!;
  const max = Math.max(...b.lines.map((l) => Math.abs(num(l.value))), Math.abs(num(b.total?.value)), 1);

  return (
    <>
      <span
        ref={anchor}
        className={`explain ${block ? "explain-block" : ""} ${open ? "is-open" : ""} ${className ?? ""}`}
        tabIndex={0}
        role="button"
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        aria-label="Show how this is calculated"
        onMouseEnter={(e) => e.nativeEvent instanceof PointerEvent && (e.nativeEvent as PointerEvent).pointerType === "touch" ? undefined : show()}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onClick={(e) => {
          // Tap on phone (or click on desktop) pins it open; a second tap closes.
          if (off()) return;
          e.stopPropagation();
          if (open && pinned) {
            setOpen(false);
            setPinned(false);
          } else {
            window.clearTimeout(timer.current);
            setOpen(true);
            setPinned(true);
          }
        }}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !off()) {
            e.preventDefault();
            setOpen((o) => !o);
            setPinned(true);
          }
        }}
      >
        {children}
      </span>
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={pop}
            id={id}
            role="tooltip"
            className={`explain-pop ${pos?.above ? "above" : "below"} ${pos ? "in" : ""}`}
            style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
            onMouseEnter={() => window.clearTimeout(timer.current)}
            onMouseLeave={hide}
          >
            {b.title && <div className="ex-title">{b.title}</div>}
            {b.formula && <div className="ex-formula">{b.formula}</div>}
            {b.lines.length > 0 && <ul className="ex-lines">
              {b.lines.map((l, i) => (
                <li key={i} style={{ animationDelay: `${60 + i * 35}ms` }} className={l.tone ? `t-${l.tone}` : undefined}>
                  <span className="ex-op">{l.op ?? ""}</span>
                  <span className="ex-label">
                    {l.label}
                    {l.note && <span className="ex-note">{l.note}</span>}
                  </span>
                  <span className="ex-val num">{fmt(l.value, l.pct, l.plain)}</span>
                  {!b.noBars && !l.pct && !l.plain && (
                    <span className="ex-bar" aria-hidden>
                      <i style={{ width: `${(Math.abs(num(l.value)) / max) * 100}%`, animationDelay: `${120 + i * 35}ms` }} className={l.op === "−" ? "minus" : ""} />
                    </span>
                  )}
                </li>
              ))}
            </ul>}
            {b.total && (
              <div className="ex-total" style={{ animationDelay: `${90 + b.lines.length * 35}ms` }}>
                <span className="ex-op">=</span>
                <span className="ex-label">{b.total.label}</span>
                <span className="ex-val num">{fmt(b.total.value, b.total.pct, b.total.plain)}</span>
              </div>
            )}
            {b.foot && <div className="ex-foot">{b.foot}</div>}
          </div>,
          document.body,
        )}
    </>
  );
}
