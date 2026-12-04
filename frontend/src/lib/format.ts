const inr0 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const inr2 = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 4 });

export type Maybe = number | null | undefined;

export function isNum(v: Maybe): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** Full INR amount, e.g. ₹12,34,567. */
export function inr(v: Maybe, opts: { decimals?: boolean; dash?: string } = {}): string {
  if (!isNum(v)) return opts.dash ?? "—";
  const s = (opts.decimals ? inr2 : inr0).format(Math.abs(v) < 0.005 ? 0 : v);
  return s;
}

/** Signed INR with explicit + for gains. */
export function inrSigned(v: Maybe): string {
  if (!isNum(v)) return "—";
  if (Math.abs(v) < 0.5) return inr(0);
  return (v > 0 ? "+" : "−") + inr(Math.abs(v));
}

/** Compact INR using Indian units: ₹12.4K, ₹3.2L, ₹1.05Cr. */
export function inrCompact(v: Maybe): string {
  if (!isNum(v)) return "—";
  const a = Math.abs(v);
  const sign = v < 0 ? "−" : "";
  if (a >= 1e7) return `${sign}₹${trim(a / 1e7)}Cr`;
  if (a >= 1e5) return `${sign}₹${trim(a / 1e5)}L`;
  if (a >= 1e3) return `${sign}₹${trim(a / 1e3)}K`;
  return `${sign}₹${Math.round(a)}`;
}

function trim(x: number) {
  return x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1).replace(/\.0$/, "") : x.toFixed(2).replace(/0$/, "").replace(/\.0?$/, "");
}

export function pct(v: Maybe, digits = 1): string {
  if (!isNum(v)) return "—";
  return `${v.toFixed(digits)}%`;
}

export function pctSigned(v: Maybe, digits = 1): string {
  if (!isNum(v)) return "—";
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}%`;
}

export function number(v: Maybe): string {
  return isNum(v) ? num.format(v) : "—";
}

const dFmt = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" });
const dShort = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short" });
const mFmt = new Intl.DateTimeFormat("en-IN", { month: "short", year: "2-digit" });
const mLong = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric" });

export function parseISO(s: string): Date {
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function fmtDate(s: string | null | undefined, short = false): string {
  if (!s) return "—";
  return (short ? dShort : dFmt).format(parseISO(s));
}

/** "2026-03" -> "Mar 26" */
export function fmtMonth(key: string, long = false): string {
  const [y, m] = key.split("-").map(Number);
  return (long ? mLong : mFmt).format(new Date(y, m - 1, 1));
}

export function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function monthKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function shiftMonth(key: string, n: number): string {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return monthKey(d);
}

export function titleCase(s: string | null | undefined): string {
  if (!s) return "—";
  return s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function sentence(s: string | null | undefined): string {
  if (!s) return "—";
  const t = s.replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
}
