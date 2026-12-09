"use client";
/**
 * v29.22 showcase features. All read-only; figures come from the backend:
 * - FinancialStory     → /api/showcase/story (restates the month's calculations)
 * - Achievements       → /api/showcase/achievements (recorded milestones only)
 * - WealthTimeline     → /api/analytics/networth-history (captured snapshots only)
 * - WhatIfSimulator    → /api/showcase/what-if (labelled projection, saves nothing)
 * - PortfolioExplorer  → /api/analytics/portfolio holdings
 */
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ResponsiveContainer, Tooltip, Treemap } from "recharts";
import { ArrowRight, BookOpen, Flag, FlaskConical, History, LayoutGrid, Trophy } from "lucide-react";
import { AnimeAchievement } from "@/components/anime/Anime";
import { ChartCard, EmptyState, LoadingState, Segmented, StatLine } from "@/components/ui";
import { ChartTable, SERIES, OTHER } from "@/components/charts";
import { useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr, inrCompact, pct, pctSigned, titleCase } from "@/lib/format";
import { useGlobalMonth } from "@/lib/month";
import type { HistoryPoint } from "@/lib/types";

/* ------------------------------------------------------------ story */
type Story = { month: string; in_progress: boolean; sentences: { text: string; page: string; tone: string; figures: Record<string, number> }[] };

export function FinancialStory({ month: fixed }: { month?: string }) {
  const [gm] = useGlobalMonth();
  const month = fixed ?? gm;
  const { data, loading } = useApi<Story>(`/api/showcase/story?month=${month}`);
  return (
    <ChartCard title="Your month in plain words" subtitle={`${fmtMonth(month, true)}${data?.in_progress ? " · in progress" : ""} · every sentence comes from your recorded figures`} action={<BookOpen size={16} className="muted" />}>
      {loading && !data ? (
        <LoadingState rows={5} />
      ) : (
        <ol className="story-list">
          {(data?.sentences ?? []).map((s, i) => (
            <li key={i} className={`story-${s.tone}`} style={{ animationDelay: `${i * 60}ms` }}>
              <span>{s.text}</span>
              {s.page && Object.keys(s.figures).length > 0 && (
                <Link href={s.page} className="story-link" aria-label="See the figures behind this">
                  <ArrowRight size={13} />
                </Link>
              )}
            </li>
          ))}
        </ol>
      )}
    </ChartCard>
  );
}

/* ----------------------------------------------------- achievements */
type Achievement = { id: string; title: string; detail: string; date: string | null };

export function Achievements({ compact }: { compact?: boolean }) {
  const { data, loading } = useApi<Achievement[]>("/api/showcase/achievements");
  return (
    <ChartCard title="Achievements" subtitle="Milestones proven by your own records; nothing estimated" action={<Trophy size={16} className="muted" />}>
      {loading && !data ? (
        <LoadingState rows={3} />
      ) : !data?.length ? (
        <EmptyState icon={Flag} title="No milestones yet" description="Record an investment, capture a snapshot or reach a goal, and it shows up here." compact />
      ) : (
        <div className={`achievement-grid ${compact ? "compact" : ""}`}>
          {(compact ? data.slice(0, 4) : data).map((a) => (
            <AnimeAchievement key={a.id} title={a.title} detail={a.detail} date={a.date ? fmtDate(a.date) : undefined} />
          ))}
        </div>
      )}
    </ChartCard>
  );
}

/* ---------------------------------------------------- wealth timeline */
export function WealthTimeline() {
  const hist = useApi<HistoryPoint[]>("/api/analytics/networth-history");
  const ach = useApi<Achievement[]>("/api/showcase/achievements").data ?? [];
  const pts = hist.data ?? [];
  const [sel, setSel] = useState<number | null>(null);
  useEffect(() => {
    if (pts.length) setSel(pts.length - 1);
  }, [pts.length]);
  if (hist.loading && !hist.data) return <ChartCard title="Wealth Timeline"><LoadingState height={160} /></ChartCard>;
  if (pts.length < 1)
    return (
      <ChartCard title="Wealth Timeline" subtitle="Built only from snapshots you capture">
        <EmptyState icon={History} title="No snapshots yet" description="Capture a snapshot on Accounts & Net Worth; the timeline grows by one point each time." compact />
      </ChartCard>
    );
  const min = Math.min(...pts.map((p) => p.net_worth));
  const max = Math.max(...pts.map((p) => p.net_worth));
  const y = (v: number) => (max === min ? 50 : 82 - ((v - min) / (max - min)) * 64);
  const x = (i: number) => (pts.length === 1 ? 50 : 4 + (i / (pts.length - 1)) * 92);
  const p = sel != null ? pts[sel] : null;
  const prev = sel != null && sel > 0 ? pts[sel - 1] : null;
  const first = pts[0];
  const marks = (d: string) => ach.filter((a) => a.date && a.date === d);
  return (
    <ChartCard title="Wealth Timeline" subtitle={`${pts.length} recorded snapshot${pts.length === 1 ? "" : "s"} · tap a point · no estimated months`} action={<History size={16} className="muted" />}>
      <div className="timeline" role="listbox" aria-label="Net worth snapshots">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="timeline-line" aria-hidden>
          <polyline pathLength={100} points={pts.map((q, i) => `${x(i)},${y(q.net_worth)}`).join(" ")} fill="none" stroke="var(--ink)" strokeWidth="0.8" vectorEffect="non-scaling-stroke" />
        </svg>
        {pts.map((q, i) => (
          <button
            key={q.snapshot_date}
            role="option"
            aria-selected={sel === i}
            className={`timeline-dot ${sel === i ? "on" : ""} ${marks(q.snapshot_date).length ? "milestone" : ""}`}
            style={{ left: `${x(i)}%`, top: `${y(q.net_worth)}%` }}
            onClick={() => setSel(i)}
            title={`${fmtDate(q.snapshot_date)}: ${inr(q.net_worth)}`}
          >
            <span className="sr-only">{fmtDate(q.snapshot_date)}</span>
          </button>
        ))}
        <div className="timeline-axis">
          <span>{fmtMonth(first.month)}</span>
          <span>{fmtMonth(pts[pts.length - 1].month)}</span>
        </div>
      </div>
      {p && (
        <div className="timeline-detail" key={p.snapshot_date}>
          <div>
            <div className="eyebrow">Snapshot · {fmtDate(p.snapshot_date)}</div>
            <div className="kpi-value num" style={{ fontSize: 26 }}>{inr(p.net_worth)}</div>
            {prev && (
              <div className={`small ${p.net_worth >= prev.net_worth ? "pos" : "neg"}`}>
                {p.net_worth >= prev.net_worth ? "▲" : "▼"} {inr(Math.abs(p.net_worth - prev.net_worth))} since {fmtDate(prev.snapshot_date, true)}
              </div>
            )}
          </div>
          <div className="stat-list" style={{ minWidth: 220 }}>
            <StatLine label="Assets" value={inr(p.total_assets)} />
            <StatLine label="Liabilities" value={inr(p.total_liabilities)} />
            <StatLine label="Since first snapshot" value={<span className={p.net_worth >= first.net_worth ? "pos" : "neg"}>{inr(p.net_worth - first.net_worth)}</span>} />
          </div>
          {marks(p.snapshot_date).map((a) => (
            <span key={a.id} className="badge gold">🏅 {a.title}</span>
          ))}
        </div>
      )}
      <ChartTable table={{ label: "Net worth snapshots", head: ["Snapshot", "Assets", "Liabilities", "Net worth"], rows: pts.map((q) => [fmtDate(q.snapshot_date), inr(q.total_assets), inr(q.total_liabilities), inr(q.net_worth)]) }} />
    </ChartCard>
  );
}

/* -------------------------------------------------- what-if simulator */
type WhatIf = {
  projection: true; label: string; start_investments: number; monthly_investment: number; monthly_basis: string; annual_return_pct: number; years: number;
  end_value: number; rows: { year: number; projected_value: number; new_money: number; growth: number }[];
  loan?: { id: number; name: string; outstanding: number; rate: number; emi: number; extra: number; months_now: number | null; months_with_extra: number | null; months_saved: number | null; interest_saved: number | null; interest_now: number };
  loans: { id: number; name: string }[];
};

export function WhatIfSimulator() {
  const [mode, setMode] = useState<"amount" | "rate">("amount");
  const [amount, setAmount] = useState("25000");
  const [rate, setRate] = useState("20");
  const [ret, setRet] = useState("10");
  const [years, setYears] = useState(10);
  const [extra, setExtra] = useState("0");
  const [loanId, setLoanId] = useState<string>("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams({ annual_return_pct: String(Math.min(30, Math.max(-20, Number(ret) || 0))), years: String(years), extra_emi: String(Math.max(0, Number(extra) || 0)) });
      if (mode === "amount") p.set("monthly_investment", String(Math.max(0, Number(amount) || 0)));
      else p.set("savings_rate_pct", String(Math.min(100, Math.max(0, Number(rate) || 0))));
      if (loanId) p.set("loan_id", loanId);
      setQ(p.toString());
    }, 300);
    return () => clearTimeout(t);
  }, [mode, amount, rate, ret, years, extra, loanId]);
  const { data, loading } = useApi<WhatIf>(q ? `/api/showcase/what-if?${q}` : null);
  const last = data?.rows[data.rows.length - 1];
  const maxV = Math.max(1, ...(data?.rows ?? []).map((r) => r.projected_value));
  return (
    <ChartCard title="What-if simulator" subtitle="Try hypothetical numbers. Nothing here changes your records." action={<span className="badge warning"><FlaskConical size={12} /> Projection</span>}>
      <div className="whatif-grid">
        <div className="whatif-inputs">
          <Segmented options={[{ value: "amount", label: "Monthly amount" }, { value: "rate", label: "Savings rate" }]} value={mode} onChange={(v) => setMode(v as "amount" | "rate")} />
          {mode === "amount" ? (
            <label className="field"><span>Invest every month (₹)</span><input className="input" type="number" min={0} step={1000} value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          ) : (
            <label className="field"><span>Save this share of income (%)</span><input className="input" type="number" min={0} max={100} value={rate} onChange={(e) => setRate(e.target.value)} /></label>
          )}
          <label className="field"><span>Assumed annual return (%)</span><input className="input" type="number" min={-20} max={30} step={0.5} value={ret} onChange={(e) => setRet(e.target.value)} /></label>
          <div className="field">
            <span>Years</span>
            <Segmented options={[5, 10, 15, 20, 30].map((y) => ({ value: y, label: `${y}` }))} value={years} onChange={(v) => setYears(Number(v))} />
          </div>
          {!!data?.loans.length && (
            <>
              <label className="field">
                <span>Extra loan payment a month (₹)</span>
                <input className="input" type="number" min={0} step={500} value={extra} onChange={(e) => setExtra(e.target.value)} />
              </label>
              {data.loans.length > 1 && (
                <label className="field">
                  <span>On loan</span>
                  <select className="input" value={loanId} onChange={(e) => setLoanId(e.target.value)}>
                    <option value="">Largest loan</option>
                    {data.loans.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </label>
              )}
            </>
          )}
        </div>
        <div className="whatif-result">
          {loading && !data ? (
            <LoadingState height={200} />
          ) : data && last ? (
            <>
              <div className="eyebrow">Projected investments in {years} years</div>
              <div className="kpi-value num whatif-big">{inr(data.end_value)}</div>
              <p className="muted small" style={{ margin: "2px 0 10px" }}>
                Starts from today&apos;s recorded investments ({inr(data.start_investments)}), adds {inr(data.monthly_investment)} a month ({data.monthly_basis}) and compounds monthly at {data.annual_return_pct}% a year.
              </p>
              <div className="whatif-bars" aria-hidden>
                {data.rows.map((r) => (
                  <div key={r.year} title={`Year ${r.year}: ${inr(r.projected_value)}`}>
                    <i style={{ height: `${(Math.max(0, data.start_investments) / maxV) * 100}%`, background: "var(--c9)" }} />
                    <i style={{ height: `${(r.new_money / maxV) * 100}%`, background: SERIES[0] }} />
                    <i style={{ height: `${(Math.max(0, r.growth) / maxV) * 100}%`, background: SERIES[1] }} />
                  </div>
                ))}
              </div>
              <div className="legend">
                <span><span className="swatch" style={{ background: "var(--c9)" }} />Today&apos;s investments</span>
                <span><span className="swatch" style={{ background: SERIES[0] }} />New money {inrCompact(last.new_money)}</span>
                <span><span className="swatch" style={{ background: SERIES[1] }} />Growth {inrCompact(last.growth)}</span>
              </div>
              {data.loan && Number(extra) > 0 && (
                <div className="whatif-loan">
                  <b>{data.loan.name}</b>:{" "}
                  {data.loan.months_saved != null ? (
                    <>paying {inr(data.loan.extra)} more a month clears it <b>{data.loan.months_saved} months sooner</b> and saves about <b className="pos">{inr(data.loan.interest_saved)}</b> in interest (estimate at {data.loan.rate}%).</>
                  ) : (
                    <>the EMI doesn&apos;t cover the interest at {data.loan.rate}%, so no payoff date can be projected.</>
                  )}
                </div>
              )}
              <ChartTable table={{ label: "What-if projection by year", head: ["Year", "Projected value", "New money", "Growth"], rows: data.rows.map((r) => [String(r.year), inr(r.projected_value), inr(r.new_money), inr(r.growth)]) }} />
            </>
          ) : null}
        </div>
      </div>
      <p className="muted small" style={{ margin: "10px 0 0" }}>{data?.label ?? "Projection"}. Returns are never guaranteed; your real net worth only changes through recorded transactions.</p>
    </ChartCard>
  );
}

/* -------------------------------------------------- portfolio explorer */
type Holding = { id: number; name: string; asset_class: string; current_value: number; invested: number; gain: number; return_pct: number | null; valuation?: string; valued_at_cost?: boolean };

export function PortfolioExplorer({ holdings }: { holdings?: Holding[] }) {
  const [cls, setCls] = useState<string | null>(null);
  const classes = useMemo(() => Array.from(new Set((holdings ?? []).map((h) => h.asset_class))), [holdings]);
  const colorOf = (c: string) => SERIES[classes.indexOf(c) % SERIES.length] ?? OTHER;
  const data = useMemo(() => {
    const hs = (holdings ?? []).filter((h) => h.current_value > 0);
    if (cls) return hs.filter((h) => h.asset_class === cls).map((h) => ({ name: h.name, size: h.current_value, cls: h.asset_class, ret: h.return_pct, gain: h.gain }));
    return classes.map((c) => {
      const inC = hs.filter((h) => h.asset_class === c);
      const v = inC.reduce((s, h) => s + h.current_value, 0);
      const inv = inC.reduce((s, h) => s + h.invested, 0);
      return { name: titleCase(c), size: v, cls: c, ret: inv > 0 ? ((v - inv) / inv) * 100 : null, gain: v - inv };
    }).filter((d) => d.size > 0);
  }, [holdings, cls, classes]);
  const total = data.reduce((s, d) => s + d.size, 0);
  if (!holdings) return <ChartCard title="Portfolio Explorer"><LoadingState height={260} /></ChartCard>;
  if (!data.length) return null;
  return (
    <ChartCard
      title="Portfolio Explorer"
      subtitle={cls ? `${titleCase(cls)} holdings, sized by current value` : "Asset classes sized by current value · click one to open it"}
      action={cls ? <button className="btn sm" onClick={() => setCls(null)}>All classes</button> : <LayoutGrid size={16} className="muted" />}
    >
      <div className="chart-box" style={{ height: 280 }} role="img" aria-label="Treemap of holdings by current value">
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <Treemap
            data={data}
            dataKey="size"
            nameKey="name"
            isAnimationActive={false}
            onClick={(n) => {
              const c = (n as unknown as { cls?: string }).cls;
              if (!cls && c) setCls(c);
            }}
            content={<TreeCell total={total} colorOf={colorOf} />}
          >
            <Tooltip content={({ active, payload }) => (active && payload?.length ? (
              <div className="chart-tooltip">
                <div className="t-title">{String(payload[0].payload.name)}</div>
                <div className="num">{inr(Number(payload[0].payload.size))} · {pct((Number(payload[0].payload.size) / total) * 100)}</div>
                <div className={`num ${Number(payload[0].payload.gain) >= 0 ? "pos" : "neg"}`}>{pctSigned(payload[0].payload.ret as number | null)}</div>
              </div>
            ) : null)} />
          </Treemap>
        </ResponsiveContainer>
      </div>
      <ChartTable table={{ label: "Portfolio by value", head: ["Holding", "Value", "Share", "Return"], rows: data.map((d) => [d.name, inr(d.size), pct((d.size / total) * 100), pctSigned(d.ret)]) }} />
    </ChartCard>
  );
}

function TreeCell(props: { x?: number; y?: number; width?: number; height?: number; name?: string; size?: number; cls?: string; ret?: number | null; total: number; colorOf: (c: string) => string; depth?: number }) {
  const { x = 0, y = 0, width = 0, height = 0, name, size = 0, cls = "", ret, total, colorOf, depth } = props;
  if (depth === 0) return null;
  const big = width > 90 && height > 46;
  return (
    <g style={{ cursor: "pointer" }}>
      <rect x={x} y={y} width={width} height={height} rx={8} fill={colorOf(cls)} stroke="var(--surface)" strokeWidth={3} opacity={0.92} />
      {big && (
        <>
          <text x={x + 10} y={y + 20} fill="#fff" fontSize={12.5} fontWeight={600}>{String(name).slice(0, Math.floor(width / 7.5))}</text>
          <text x={x + 10} y={y + 37} fill="rgba(255,255,255,0.85)" fontSize={11.5}>
            {inrCompact(size)} · {pct((size / total) * 100, 0)}{ret != null ? ` · ${ret >= 0 ? "+" : ""}${ret.toFixed(1)}%` : ""}
          </text>
        </>
      )}
    </g>
  );
}
