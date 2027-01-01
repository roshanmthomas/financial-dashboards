"use client";
import { WhatIfSimulator } from "@/components/showcase/Showcase";
import { calcBd } from "@/lib/breakdowns";
import { useEffect, useState } from "react";
import { CalendarPlus, Percent, Telescope, Wallet } from "lucide-react";
import { Insight } from "@/components/Insight";
import { StatTile } from "@/components/visuals";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AXIS, ChartTooltip, GRID, INK, Legend, SERIES } from "@/components/charts";
import { Alert, ChartCard, EmptyState, LoadingState, PageHeader, Segmented, More } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtMonth, inr, inrCompact } from "@/lib/format";

type Forecast = { available: boolean; reason?: string; start_net_worth: number; monthly_savings: number; basis: string; annual_return_pct: number; rows: { month: string; projected_investments: number; projected_net_worth: number }[] };

export default function ForecastPage() {
  const [years, setYears] = useState(5);
  const [ret, setRet] = useState("8");
  const [savings, setSavings] = useState("");
  // Debounce typed inputs so each keystroke doesn't trigger a request.
  const [inputs, setInputs] = useState({ ret, savings });
  useEffect(() => {
    const t = setTimeout(() => setInputs({ ret, savings }), 400);
    return () => clearTimeout(t);
  }, [ret, savings]);
  const q = new URLSearchParams({ months: String(years * 12), annual_return_pct: String(Math.min(30, Math.max(-20, Number(inputs.ret) || 0))) });
  if (inputs.savings.trim() !== "" && !Number.isNaN(Number(inputs.savings))) q.set("monthly_savings", inputs.savings);
  const { data, loading, error } = useApi<Forecast>(`/api/analytics/forecast?${q}`);
  const last = data?.rows?.[data.rows.length - 1];

  return (
    <>
      <PageHeader title="Forecast" description="A forward projection from today's net worth. This is an illustration based on your assumptions, not historical data or a guarantee." />
      <div className="card card-pad">
        <div className="flex wrap" style={{ gap: 18, alignItems: "flex-end" }}>
          <div className="field">
            <label>Horizon</label>
            <Segmented options={[1, 3, 5, 10, 20].map((y) => ({ value: y, label: `${y}Y` }))} value={years} onChange={(v) => setYears(Number(v))} />
          </div>
          <div className="field">
            <label>Scenario</label>
            <Segmented
              options={[
                { value: "6", label: "Cautious 6%" },
                { value: "8", label: "Base 8%" },
                { value: "11", label: "Optimistic 11%" },
              ]}
              value={["6", "8", "11"].includes(ret) ? ret : ("custom" as string)}
              onChange={(v) => setRet(String(v))}
            />
          </div>
          <div className="field" style={{ width: 160 }}>
            <label htmlFor="ret">Expected annual return (%)</label>
            <input id="ret" className="input" type="number" step="0.5" min={-20} max={30} value={ret} onChange={(e) => setRet(e.target.value)} />
          </div>
          <div className="field" style={{ width: 220 }}>
            <label htmlFor="sav">Monthly saving & investing (₹)</label>
            <input id="sav" className="input" type="number" step="1000" placeholder="Use my recent average" value={savings} onChange={(e) => setSavings(e.target.value)} />
          </div>
        </div>
      </div>
      {error && <div className="section"><Alert tone="error">{error}</Alert></div>}
      {loading && !data ? (
        <div className="section"><LoadingState /></div>
      ) : data && !data.available ? (
        <div className="card section"><EmptyState title="Not enough data to project" description={data.reason} /></div>
      ) : data ? (
        <>
          {last && (() => {
            const months = years * 12; // rows are quarterly, so count months from the horizon
            const added = data.monthly_savings * months;
            const growth = last.projected_net_worth - data.start_net_worth - added;
            const endYear = last.month.slice(0, 4);
            return (
              <div className="section">
                <Insight
                  icon={Telescope}
                  eyebrow="If your assumptions hold"
                  headline={
                    <>
                      Adding <b>{inr(data.monthly_savings)}</b> a month at <b>{data.annual_return_pct}%</b> a year could take your net worth from {inr(data.start_net_worth)} to <b>{inr(last.projected_net_worth)}</b> by {endYear}
                      {growth > 0 ? <>, with <b className="pos">{inr(growth)}</b> of that coming from growth rather than new money.</> : "."}
                    </>
                  }
                  facts={[
                    { label: "New money you add", value: inr(added) },
                    { label: "Growth on investments", value: inr(growth), tone: growth >= 0 ? "pos" : "neg" },
                    { label: "Illustration only", value: "not a guarantee" },
                  ]}
                />
              </div>
            );
          })()}
          <div className="grid g-4 section">
            <StatTile icon={Wallet} tone="ink" label="Net worth today" value={inr(data.start_net_worth)} />
            <StatTile icon={CalendarPlus} tone="teal" label="Monthly addition" value={inr(data.monthly_savings)} sub={data.basis === "user_input" ? "Your input" : "Your recent average"} />
            <StatTile breakdown={calcBd(`Projected in ${years} year${years > 1 ? "s" : ""}`, [{ label: "Net worth today", value: data.start_net_worth, op: "" }, { label: `Added: ${inr(data.monthly_savings)} × ${years * 12} months`, value: data.monthly_savings * years * 12, op: "+" }, { label: `Growth at ${data.annual_return_pct}% on investments`, value: (last?.projected_net_worth ?? 0) - data.start_net_worth - data.monthly_savings * years * 12, op: "+" }], { label: "Projected", value: last?.projected_net_worth ?? 0 }, { foot: "Illustrative. Returns are not guaranteed." })} icon={Telescope} tone="olive" label={`Projected in ${years} year${years > 1 ? "s" : ""}`} value={inr(last?.projected_net_worth)} sub="Illustrative" />
            <StatTile icon={Percent} tone="ochre" label="Assumed return" value={`${data.annual_return_pct}% a year`} sub="Applied to investments only" />
          </div>
          <div className="section">
            <ChartCard title="Projected net worth" subtitle={`Projection · basis: ${data.basis}`}>
              <div className="chart-box" style={{ height: 320 }}>
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <LineChart data={data.rows} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                    <CartesianGrid stroke={GRID} vertical={false} />
                    <XAxis dataKey="month" tickFormatter={(m) => fmtMonth(m)} tick={{ fontSize: 11.5, fill: AXIS.fill }} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={20} />
                    <YAxis tickFormatter={inrCompact} tick={{ fontSize: 11.5, fill: AXIS.fill }} tickLine={false} axisLine={false} width={64} />
                    <Tooltip content={<ChartTooltip labelFormatter={(m) => `${fmtMonth(m, true)} (projected)`} />} />
                    <Line type="monotone" dataKey="projected_net_worth" name="Projected net worth" stroke={INK} strokeWidth={2.4} strokeDasharray="6 4" dot={false} />
                    <Line type="monotone" dataKey="projected_investments" name="Projected investments" stroke={SERIES[0]} strokeWidth={2} strokeDasharray="6 4" dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
              <Legend items={[{ label: "Projected net worth", color: INK, dashed: true }, { label: "Projected investments", color: SERIES[0], dashed: true }]} />
            </ChartCard>
          </div>
          <More title="Try a different amount" hint="See what saving more, or paying a loan faster, would do">
            <WhatIfSimulator />
          </More>
          <More title="How this is worked out" hint="What is and is not included">
            <p className="small" style={{ margin: 0 }}>Investments grow at the assumed return (compounded monthly) and receive the monthly addition; other assets and liabilities are held flat. Taxes, inflation and loan amortisation are not modelled.</p>
          </More>
        </>
      ) : null}
    </>
  );
}
