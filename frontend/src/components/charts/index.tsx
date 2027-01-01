"use client";
/**
 * Reusable Recharts components. Every chart:
 *  - plots only data passed in (no synthesised history),
 *  - formats values in INR, shows a tooltip and (for >1 series) a legend,
 *  - renders an EmptyState when there is nothing to plot,
 *  - has a fixed height so it never shifts layout while loading.
 */
import { LineChart as LineIcon, PieChart as PieIcon, BarChart3 } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { fmtMonth, inr, inrCompact, isNum, pct, titleCase } from "@/lib/format";
import type { CashflowMonth, HistoryPoint } from "@/lib/types";
import { EmptyState, LoadingState } from "../ui";

/** Olive/teal categorical order (validated, see globals.css --c1..--c8). Assign in order, never cycle past 8: fold into "Other". */
export const SERIES = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "var(--c5)", "var(--c6)", "var(--c7)", "var(--c8)"];
export const OTHER = "var(--c9)";
/** Deep brand ink for the single "total" series (net worth, savings, invested). */
export const INK = "var(--ink)";
export const NEG = "var(--negative)";
export const WARN = "var(--warning)";
/** Parts under one rupee are rounding, not money: never drawn or listed. */
export const MIN_PART = 1;
export const GRID = "var(--grid)";
export const AXIS = { fontSize: 11.5, fill: "var(--text-muted)" };
export const CURSOR = { fill: "var(--cursor)" };
const BASE = "var(--base-track)";
/** One drawing rhythm for every chart. Recharts' default "auto" already skips animation when the OS asks for reduced motion. */
const DRAW = { animationDuration: 850, animationEasing: "ease-out" as const };

/* ---------------------------------------------------------------- tooltip */
type TPayload = { name?: string; value?: number | string; color?: string; dataKey?: string | number; payload?: Record<string, unknown> };

export function ChartTooltip({
  active,
  payload,
  label,
  labelFormatter,
  valueFormatter = (v: number) => inr(v),
  total,
}: {
  active?: boolean;
  payload?: TPayload[];
  label?: string | number;
  labelFormatter?: (l: string) => string;
  valueFormatter?: (v: number, key?: string) => string;
  total?: { label: string; value: (p: Record<string, unknown>) => number | null };
}) {
  if (!active || !payload?.length) return null;
  const visible = payload.filter((p) => p.dataKey !== "__base" && isNum(Number(p.value)) && p.value !== null);
  if (!visible.length) return null;
  return (
    <div className="chart-tooltip">
      {label !== undefined && <div className="t-title">{labelFormatter ? labelFormatter(String(label)) : String(label)}</div>}
      {visible.map((p) => (
        <div className="t-row" key={String(p.dataKey ?? p.name)}>
          <span className="t-key">
            <span className="swatch" style={{ background: p.color }} />
            {p.name}
          </span>
          <span className="num">{valueFormatter(Number(p.value), String(p.dataKey))}</span>
        </div>
      ))}
      {total && payload[0]?.payload && isNum(total.value(payload[0].payload)) && (
        <div className="t-row" style={{ borderTop: "1px solid var(--border)", marginTop: 4, paddingTop: 4, fontWeight: 600 }}>
          <span>{total.label}</span>
          <span className="num">{inr(total.value(payload[0].payload))}</span>
        </div>
      )}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="legend" aria-hidden={false}>
      {items.map((i) => (
        <span key={i.label}>
          <span className="swatch" style={{ background: i.dashed ? "transparent" : i.color, border: i.dashed ? `2px dashed ${i.color}` : undefined, width: i.dashed ? 14 : 9, height: i.dashed ? 0 : 9 }} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

/** v29.22: every chart carries an accessible label and a "View as table" alternative. */
export type ChartTableData = { label: string; head: string[]; rows: ReactNode[][] };

export function ChartTable({ table }: { table: ChartTableData }) {
  if (!table.rows.length) return null;
  return (
    <details className="chart-table">
      <summary>View as table</summary>
      <div className="table-wrap">
        <table className="table dense">
          <caption className="sr-only">{table.label}</caption>
          <thead>
            <tr>{table.head.map((h, i) => <th key={h} className={i ? "num" : undefined}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {table.rows.map((r, i) => (
              <tr key={i}>{r.map((c, j) => <td key={j} className={j ? "num" : undefined}>{c}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Frame({ height, loading, empty, children, table }: { height: number; loading?: boolean; empty?: ReactNode; children: ReactNode; table?: ChartTableData }) {
  if (loading) return <LoadingState height={height} />;
  if (empty) return <div style={{ minHeight: height, display: "grid", alignItems: "center" }}>{empty}</div>;
  return (
    <>
      <div className="chart-box" style={{ height }} role="img" aria-label={table ? `${table.label}. Open “View as table” below for the figures.` : "Chart"}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          {children as React.ReactElement}
        </ResponsiveContainer>
      </div>
      {table && <ChartTable table={table} />}
    </>
  );
}

/* ---------------------------------------------------------- NetWorthChart */
export function NetWorthChart({ history, loading, height = 300 }: { history?: HistoryPoint[]; loading?: boolean; height?: number }) {
  const data = history ?? [];
  const empty =
    data.length < 2 ? (
      <EmptyState
        icon={LineIcon}
        title={data.length === 1 ? "One snapshot recorded" : "No net-worth history yet"}
        description={
          <>
            The trend is drawn only from month-end snapshots you capture, never from estimated values.
            {data.length === 1 ? " Capture another snapshot next month to see the trend." : " Capture your first snapshot from Accounts & Net Worth."}
          </>
        }
        action={<a className="btn sm" href="/accounts">Go to Accounts &amp; Net Worth</a>}
      />
    ) : null;
  return (
    <>
      <Frame
        height={height}
        loading={loading}
        empty={empty}
        table={{ label: "Net worth from recorded snapshots", head: ["Month", "Total assets", "Total liabilities", "Net worth"], rows: data.map((d) => [fmtMonth(d.month, true), inr(d.total_assets), inr(d.total_liabilities), inr(d.net_worth)]) }}
      >
        <LineChart data={data} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="month" tickFormatter={(m) => fmtMonth(m)} tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={16} />
          <YAxis tickFormatter={inrCompact} tick={AXIS} tickLine={false} axisLine={false} width={64} />
          <Tooltip content={<ChartTooltip labelFormatter={(m) => fmtMonth(m, true)} />} />
          <Line {...DRAW} type="monotone" dataKey="total_assets" name="Total assets" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} />
          <Line {...DRAW} type="monotone" dataKey="total_liabilities" name="Total liabilities" stroke={SERIES[1]} strokeWidth={2} dot={{ r: 3 }} activeDot={{ r: 5 }} />
          <Line {...DRAW} type="monotone" dataKey="net_worth" name="Net worth" stroke={INK} strokeWidth={2.6} dot={{ r: 3.5 }} activeDot={{ r: 5.5 }} />
        </LineChart>
      </Frame>
      {!empty && !loading && (
        <Legend
          items={[
            { label: "Net worth", color: INK },
            { label: "Total assets", color: SERIES[0] },
            { label: "Total liabilities", color: SERIES[1] },
          ]}
        />
      )}
    </>
  );
}

/* ------------------------------------------------------------- DonutChart */
export type Slice = { key: string; label: string; value: number };

export function DonutChart({
  data,
  centerLabel,
  loading,
  height = 220,
  emptyTitle = "Nothing to show yet",
  emptyDescription,
  colorFor,
}: {
  data: Slice[];
  /** Fixed colour per slice key (keeps colours matched with other charts on the page). */
  colorFor?: (key: string) => string;
  centerLabel: string;
  loading?: boolean;
  height?: number;
  emptyTitle?: string;
  emptyDescription?: ReactNode;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const clean = useMemo(() => {
    const pos = data.filter((d) => d.value > 0).sort((a, b) => b.value - a.value);
    if (pos.length <= 8) return pos;
    const head = pos.slice(0, 7);
    const rest = pos.slice(7).reduce((s, d) => s + d.value, 0);
    return [...head, { key: "__other", label: "Other", value: rest }];
  }, [data]);
  const total = clean.reduce((s, d) => s + d.value, 0);
  if (loading) return <LoadingState height={height} />;
  if (!clean.length) return <EmptyState icon={PieIcon} title={emptyTitle} description={emptyDescription} />;
  const color = (i: number, key: string) => (key === "__other" ? OTHER : colorFor ? colorFor(key) : SERIES[i % SERIES.length]);
  const active = hover !== null ? clean[hover] : null;
  return (
    <div className="donut-wrap">
      <div className="chart-box" style={{ height, maxWidth: 240, width: "100%", margin: "0 auto" }}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <PieChart>
            <Pie
              data={clean}
              dataKey="value"
              nameKey="label"
              innerRadius="64%"
              outerRadius="96%"
              paddingAngle={clean.length > 1 ? 1.5 : 0}
              stroke="var(--surface)"
              strokeWidth={2}
              isAnimationActive={false}
              onMouseEnter={(_, i) => setHover(i)}
              onMouseLeave={() => setHover(null)}
            >
              {clean.map((d, i) => (
                <Cell key={d.key} fill={color(i, d.key)} opacity={hover === null || hover === i ? 1 : 0.45} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <div className="donut-center">
          <span className="l">{active ? active.label : centerLabel}</span>
          <span className="v num">{inrCompact(active ? active.value : total)}</span>
          {active && <span className="muted small">{pct((active.value / total) * 100)}</span>}
        </div>
      </div>
      <div className="alloc-list" role="list">
        {clean.map((d, i) => (
          <div
            key={d.key}
            role="listitem"
            className={`alloc-row ${hover === i ? "active" : ""}`}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
          >
            <span className="swatch" style={{ background: color(i, d.key), width: 10, height: 10 }} />
            <span className="name">{d.label}</span>
            <span className="num">{inr(d.value)}</span>
            <span className="pct num">{pct((d.value / total) * 100)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------- CashFlowChart */
const CF_SERIES = [
  { key: "income", label: "Income", color: SERIES[0] },
  { key: "expenses", label: "Expenses", color: SERIES[1] },
  { key: "investment", label: "Investments", color: SERIES[3] },
  { key: "loan_payment", label: "Loan payments", color: SERIES[4] },
  { key: "savings", label: "Savings", color: INK },
] as const;

export function CashFlowChart({ months, loading, height = 300 }: { months?: CashflowMonth[]; loading?: boolean; height?: number }) {
  const data = (months ?? []).filter((m, i, arr) => m.txn_count > 0 || arr.slice(0, i).some((x) => x.txn_count > 0));
  const empty = !data.some((m) => m.txn_count > 0) ? (
    <EmptyState icon={BarChart3} title="No transactions recorded yet" description="Add income and expense transactions to see monthly cash flow. Transfers between your own accounts are excluded." />
  ) : null;
  return (
    <>
      <Frame
        height={height}
        loading={loading}
        empty={empty}
        table={{ label: "Monthly income, expenses, investments, loan payments and savings", head: ["Month", ...CF_SERIES.map((c) => c.label)], rows: data.map((m) => [fmtMonth(m.month, true), ...CF_SERIES.map((c) => inr(m[c.key]))]) }}
      >
        <BarChart data={data} margin={{ top: 8, right: 8, left: 4, bottom: 0 }} barGap={2} barCategoryGap="22%">
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="month" tickFormatter={(m) => fmtMonth(m)} tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} />
          <YAxis tickFormatter={inrCompact} tick={AXIS} tickLine={false} axisLine={false} width={64} />
          <ReferenceLine y={0} stroke={BASE} />
          <Tooltip cursor={CURSOR} content={<ChartTooltip labelFormatter={(m) => fmtMonth(m, true)} />} />
          {CF_SERIES.map((s) => (
            <Bar {...DRAW} key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[3, 3, 0, 0]} maxBarSize={18} />
          ))}
        </BarChart>
      </Frame>
      {!empty && !loading && <Legend items={CF_SERIES.map((s) => ({ label: s.label, color: s.color }))} />}
    </>
  );
}

/* ------------------------------------------------------- MonthTrendChart */
/** v29.28: two bars a month, spent and saved. The open month is solid; the others are quiet and can be tapped. */
export function MonthTrendChart({ rows, selected, onPick, height = 250 }: { rows: { month: string; income: number; spent: number; saved: number }[]; selected: string; onPick: (m: string) => void; height?: number }) {
  const data = rows.filter((r, i) => r.income > 0 || r.spent > 0 || r.month === selected || rows.slice(0, i).some((x) => x.income > 0 || x.spent > 0));
  const empty = !rows.some((r) => r.income > 0 || r.spent > 0) ? <EmptyState icon={BarChart3} title="No earlier months to compare yet" compact /> : null;
  const pick = (d: unknown) => {
    const m = (d as { payload?: { month?: string }; month?: string })?.payload?.month ?? (d as { month?: string })?.month;
    if (m) onPick(m);
  };
  return (
    <>
      <Frame height={height} empty={empty} table={{ label: "Income, spending and savings by month", head: ["Month", "Income", "Spent", "Saved"], rows: data.map((r) => [fmtMonth(r.month, true), inr(r.income), inr(r.spent), inr(r.saved)]) }}>
        <BarChart data={data} margin={{ top: 8, right: 8, left: 4, bottom: 0 }} barGap={3} barCategoryGap="28%">
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="month" tickFormatter={(m) => fmtMonth(m)} tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} />
          <YAxis tickFormatter={inrCompact} tick={AXIS} tickLine={false} axisLine={false} width={60} />
          <Tooltip cursor={CURSOR} content={<ChartTooltip labelFormatter={(m) => fmtMonth(m, true)} />} />
          {([["spent", "Spent", SERIES[1]], ["saved", "Saved", SERIES[0]]] as const).map(([k, name, color]) => (
            <Bar {...DRAW} key={k} dataKey={k} name={name} fill={color} radius={[4, 4, 0, 0]} maxBarSize={30} onClick={pick} style={{ cursor: "pointer" }}>
              {data.map((r) => <Cell key={r.month} fillOpacity={r.month === selected ? 1 : 0.42} />)}
            </Bar>
          ))}
        </BarChart>
      </Frame>
      {!empty && <Legend items={[{ label: "Spent", color: SERIES[1] }, { label: "Saved (invested, loan principal, kept in bank)", color: SERIES[0] }]} />}
    </>
  );
}

/* ------------------------------------------------------ SavingsRateChart */
export function SavingsRateChart({ months, loading, height = 240 }: { months?: CashflowMonth[]; loading?: boolean; height?: number }) {
  const data = (months ?? []).filter((m) => m.txn_count > 0).map((m) => ({ month: m.month, rate: m.savings_rate }));
  const empty =
    data.filter((d) => isNum(d.rate)).length < 1 ? (
      <EmptyState icon={LineIcon} title="No savings rate yet" description="Savings rate needs at least one month with recorded income." compact />
    ) : null;
  return (
    <Frame height={height} loading={loading} empty={empty} table={{ label: "Savings rate by month", head: ["Month", "Savings rate"], rows: data.map((d) => [fmtMonth(d.month, true), isNum(d.rate) ? pct(d.rate) : "—"]) }}>
      <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="month" tickFormatter={(m) => fmtMonth(m)} tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} />
        <YAxis tickFormatter={(v) => `${v}%`} tick={AXIS} tickLine={false} axisLine={false} width={44} />
        <ReferenceLine y={0} stroke={BASE} />
        <Tooltip content={<ChartTooltip labelFormatter={(m) => fmtMonth(m, true)} valueFormatter={(v) => pct(v)} />} />
        <Line {...DRAW} type="monotone" dataKey="rate" name="Savings rate" stroke={SERIES[0]} strokeWidth={2.2} dot={{ r: 3 }} connectNulls={false} />
      </LineChart>
    </Frame>
  );
}

/* --------------------------------------------- PortfolioPerformanceChart */
export function PortfolioPerformanceChart({
  history,
  byClass,
  loading,
  height = 280,
}: {
  history?: HistoryPoint[];
  byClass?: { asset_class: string; invested: number; current_value: number }[];
  loading?: boolean;
  height?: number;
}) {
  const series = (history ?? []).filter((h) => h.invested_amount > 0 || h.market_value > 0);
  if (series.length >= 2) {
    return (
      <>
        <Frame
          height={height}
          loading={loading}
          table={{ label: "Invested amount and market value by month", head: ["Month", "Invested", "Market value", "Unrealised gain"], rows: series.map((h) => [fmtMonth(h.month, true), inr(h.invested_amount), inr(h.market_value), inr(h.market_value - h.invested_amount)]) }}
        >
          <AreaChart data={series} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
            <defs>
              <linearGradient id="mv" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={SERIES[0]} stopOpacity={0.22} />
                <stop offset="100%" stopColor={SERIES[0]} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="month" tickFormatter={(m) => fmtMonth(m)} tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} />
            <YAxis tickFormatter={inrCompact} tick={AXIS} tickLine={false} axisLine={false} width={64} />
            <Tooltip
              content={
                <ChartTooltip
                  labelFormatter={(m) => fmtMonth(m, true)}
                  total={{ label: "Unrealised gain", value: (p) => Number(p.market_value) - Number(p.invested_amount) }}
                />
              }
            />
            <Area {...DRAW} type="monotone" dataKey="market_value" name="Market value" stroke={SERIES[0]} fill="url(#mv)" strokeWidth={2.2} />
            <Area {...DRAW} type="monotone" dataKey="invested_amount" name="Invested" stroke={INK} strokeDasharray="5 4" fill="none" strokeWidth={2} />
          </AreaChart>
        </Frame>
        <Legend items={[{ label: "Market value", color: SERIES[0] }, { label: "Invested", color: INK, dashed: true }]} />
      </>
    );
  }
  const data = (byClass ?? []).map((c) => ({ ...c, label: titleCase(c.asset_class) }));
  const empty = !data.length ? (
    <EmptyState icon={BarChart3} title="No holdings yet" description="Add stock, ETF and mutual fund holdings to see invested amount against current value." />
  ) : null;
  return (
    <>
      <Frame
        height={height}
        loading={loading}
        empty={empty}
        table={{ label: "Invested against current value by asset class", head: ["Asset class", "Invested", "Current value"], rows: data.map((c) => [c.label, inr(c.invested), inr(c.current_value)]) }}
      >
        <BarChart data={data} margin={{ top: 8, right: 8, left: 4, bottom: 0 }} barGap={3}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} />
          <YAxis tickFormatter={inrCompact} tick={AXIS} tickLine={false} axisLine={false} width={64} />
          <Tooltip
            cursor={CURSOR}
            content={<ChartTooltip total={{ label: "Unrealised gain", value: (p) => Number(p.current_value) - Number(p.invested) }} />}
          />
          <Bar {...DRAW} dataKey="invested" name="Invested" fill={INK} radius={[3, 3, 0, 0]} maxBarSize={34} />
          <Bar {...DRAW} dataKey="current_value" name="Current value" fill={SERIES[0]} radius={[3, 3, 0, 0]} maxBarSize={34} />
        </BarChart>
      </Frame>
      {!empty && !loading && (
        <>
          <Legend items={[{ label: "Invested", color: INK }, { label: "Current value", color: SERIES[0] }]} />
          <p className="muted small" style={{ margin: "8px 0 0" }}>
            Showing current position by asset class. A performance trend appears once two or more month-end snapshots exist.
          </p>
        </>
      )}
    </>
  );
}

/* -------------------------------------------------------------- HBarChart */
export function HBarChart({
  data,
  loading,
  color = SERIES[1],
  emptyTitle = "No data for this period",
  emptyDescription,
  name = "Amount",
}: {
  data: { label: string; value: number }[];
  loading?: boolean;
  color?: string;
  emptyTitle?: string;
  emptyDescription?: ReactNode;
  name?: string;
}) {
  const rows = data.filter((d) => d.value > 0).slice(0, 12);
  const height = Math.max(160, rows.length * 32 + 20);
  const empty = !rows.length ? <EmptyState icon={BarChart3} title={emptyTitle} description={emptyDescription} compact /> : null;
  return (
    <Frame height={empty ? 160 : height} loading={loading} empty={empty} table={{ label: name, head: ["Item", name], rows: rows.map((r) => [r.label, inr(r.value)]) }}>
      <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }} barCategoryGap="28%">
        <CartesianGrid stroke={GRID} horizontal={false} />
        <XAxis type="number" tickFormatter={inrCompact} tick={AXIS} tickLine={false} axisLine={false} />
        <YAxis type="category" dataKey="label" tick={{ ...AXIS, fill: "var(--text-soft)" }} tickLine={false} axisLine={false} width={118} />
        <Tooltip cursor={CURSOR} content={<ChartTooltip />} />
        <Bar {...DRAW} dataKey="value" name={name} fill={color} radius={[0, 4, 4, 0]} maxBarSize={18} />
      </BarChart>
    </Frame>
  );
}

/* --------------------------------------------------------- StackedBarChart */
export function StackedBarChart({
  rows,
  series,
  loading,
  height = 260,
  emptyTitle = "No data yet",
  emptyDescription,
  colorFor,
}: {
  rows: Record<string, string | number>[];
  series: string[];
  /** Fixed colour per series so an entity keeps its colour when others are absent. */
  colorFor?: (series: string, i: number) => string;
  loading?: boolean;
  height?: number;
  emptyTitle?: string;
  emptyDescription?: ReactNode;
}) {
  const has = rows.some((r) => series.some((s) => Number(r[s] ?? 0) > 0));
  const empty = !has ? <EmptyState icon={BarChart3} title={emptyTitle} description={emptyDescription} compact /> : null;
  const colors = series.map((s, i) => (colorFor ? colorFor(s, i) : i < SERIES.length ? SERIES[i] : OTHER));
  return (
    <>
      <Frame
        height={height}
        loading={loading}
        empty={empty}
        table={{ label: "Monthly totals by series", head: ["Month", ...series, "Total"], rows: rows.map((r) => [fmtMonth(String(r.month), true), ...series.map((k) => inr(Number(r[k] ?? 0))), inr(series.reduce((t, k) => t + Number(r[k] ?? 0), 0))]) }}
      >
        <BarChart data={rows} margin={{ top: 8, right: 8, left: 4, bottom: 0 }} barCategoryGap="26%">
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="month" tickFormatter={(m) => fmtMonth(String(m))} tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} />
          <YAxis tickFormatter={inrCompact} tick={AXIS} tickLine={false} axisLine={false} width={64} />
          <Tooltip
            cursor={CURSOR}
            content={<ChartTooltip labelFormatter={(m) => fmtMonth(m, true)} total={{ label: "Total", value: (p) => series.reduce((s, k) => s + Number(p[k] ?? 0), 0) }} />}
          />
          {series.map((s, i) => (
            <Bar {...DRAW} key={s} dataKey={s} name={s} stackId="a" fill={colors[i]} stroke="var(--surface)" strokeWidth={1} maxBarSize={30} />
          ))}
        </BarChart>
      </Frame>
      {!empty && !loading && <Legend items={series.map((s, i) => ({ label: s, color: colors[i] }))} />}
    </>
  );
}

/* ---------------------------------------------------------- WaterfallChart */
export function WaterfallChart({ month, loading, height = 260 }: { month?: CashflowMonth; loading?: boolean; height?: number }) {
  const data = useMemo(() => {
    if (!month || month.txn_count === 0) return [];
    const steps = [
      { label: "Income", delta: month.income, kind: "in" },
      { label: "Expenses", delta: -month.expenses, kind: "out" },
      { label: "Investments", delta: -month.investment, kind: "inv" },
      { label: "Loans", delta: -month.loan_payment, kind: "out" },
    ];
    let run = 0;
    const out = steps.map((s) => {
      const start = run;
      run += s.delta;
      return { label: s.label, range: [Math.min(start, run), Math.max(start, run)], signed: s.delta, kind: s.kind };
    });
    out.push({ label: "Left", range: [Math.min(0, run), Math.max(0, run)], signed: run, kind: run >= 0 ? "total" : "deficit" });
    return out;
  }, [month]);
  const empty = !data.length ? <EmptyState icon={BarChart3} title="No cash flow this month" description="Record transactions for this month to see where income went." compact /> : null;
  const fill = (k: string) => (k === "in" ? SERIES[0] : k === "inv" ? SERIES[3] : k === "total" ? INK : k === "deficit" ? NEG : SERIES[1]);
  return (
    <Frame height={height} loading={loading} empty={empty} table={{ label: "Where the month's income went", head: ["Step", "Amount"], rows: data.map((d) => [d.label, inr(d.signed)]) }}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 4, bottom: 0 }} barCategoryGap="24%">
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} interval={0} />
        <YAxis tickFormatter={inrCompact} tick={AXIS} tickLine={false} axisLine={false} width={64} />
        <ReferenceLine y={0} stroke={BASE} />
        <Tooltip
          cursor={CURSOR}
          content={({ active, payload, label }) =>
            active && payload?.length ? (
              <div className="chart-tooltip">
                <div className="t-title">{String(label)}</div>
                <div className="num">{inr(Number((payload[0].payload as { signed: number }).signed))}</div>
              </div>
            ) : null
          }
        />
        <Bar {...DRAW} dataKey="range" radius={[3, 3, 3, 3]} maxBarSize={46}>
          {data.map((d) => (
            <Cell key={d.label} fill={fill(d.kind)} />
          ))}
        </Bar>
      </BarChart>
    </Frame>
  );
}

/* -------------------------------------------------------- SimpleLineChart */
export function SimpleLineChart({
  data,
  xKey,
  yKey,
  name,
  height = 220,
  xFormatter = (v: string) => v,
  emptyTitle = "Not enough history",
  emptyDescription,
}: {
  data: Record<string, unknown>[];
  xKey: string;
  yKey: string;
  name: string;
  height?: number;
  xFormatter?: (v: string) => string;
  emptyTitle?: string;
  emptyDescription?: ReactNode;
}) {
  const empty = data.length < 2 ? <EmptyState icon={LineIcon} title={emptyTitle} description={emptyDescription} compact /> : null;
  return (
    <Frame height={empty ? 160 : height} empty={empty} table={{ label: name, head: ["Period", name], rows: data.map((d) => [xFormatter(String(d[xKey])), inr(Number(d[yKey]))]) }}>
      <LineChart data={data} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
        <CartesianGrid stroke={GRID} vertical={false} />
        <XAxis dataKey={xKey} tickFormatter={xFormatter} tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={16} />
        <YAxis tickFormatter={inrCompact} tick={AXIS} tickLine={false} axisLine={false} width={64} />
        <Tooltip content={<ChartTooltip labelFormatter={xFormatter} />} />
        <Line {...DRAW} type="monotone" dataKey={yKey} name={name} stroke={SERIES[0]} strokeWidth={2.2} dot={{ r: 3 }} />
      </LineChart>
    </Frame>
  );
}
