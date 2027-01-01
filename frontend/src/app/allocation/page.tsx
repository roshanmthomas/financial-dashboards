"use client";
import { listBd } from "@/lib/breakdowns";
import { Crosshair, Layers, PieChart as PieIcon, Plus, Scale } from "lucide-react";
import { Insight } from "@/components/Insight";
import { DivergingBars, StatTile } from "@/components/visuals";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AXIS, ChartTooltip, DonutChart, GRID, INK, Legend, SERIES } from "@/components/charts";
import { DataTable } from "@/components/DataTable";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { Alert, ChartCard, CurrencyDisplay, EmptyState, PageHeader, More } from "@/components/ui";
import { useApi } from "@/lib/api";
import { inr, pct } from "@/lib/format";
import type { Row } from "@/lib/types";

type Review = { tracked_assets: number; targets_total: number | null; rows: { bucket: string; label: string; value: number; actual_pct: number | null; target_pct: number | null; drift_pct: number | null; rebalance_amount: number | null }[] };

export default function AllocationPage() {
  const rev = useApi<Review>("/api/analytics/allocation-review");
  const targets = useApi<Row[]>("/api/allocation-targets");
  const ed = useResourceEditor("allocation-targets", (t) => String(t.bucket));
  const rows = rev.data?.rows ?? [];
  const hasTargets = rows.some((r) => r.target_pct != null);
  const raw = (bucket: string) => (targets.data ?? []).find((t) => t.bucket === bucket);
  const maxDrift = rows.reduce((m, r) => Math.max(m, Math.abs(r.drift_pct ?? 0)), 0);
  const largest = [...rows].sort((a, b) => b.value - a.value)[0];
  const worst = [...rows].filter((r) => r.drift_pct != null).sort((a, b) => Math.abs(b.drift_pct!) - Math.abs(a.drift_pct!))[0];
  const offTrack = rows.filter((r) => r.drift_pct != null && Math.abs(r.drift_pct) > 5);
  const chartData = rows.map((r) => ({ label: r.label, actual: r.actual_pct ?? 0, target: r.target_pct ?? 0 }));

  return (
    <>
      <PageHeader
        title="Investment Allocation"
        description="Your actual allocation across tracked assets compared with the targets you set."
        actions={<button className="btn primary" onClick={() => ed.create()}><Plus size={15} /> Set target</button>}
      />
      <Insight
        loading={rev.loading && !rev.data}
        icon={Scale}
        tone={offTrack.length ? "warn" : "teal"}
        headline={
          largest && rev.data ? (
            hasTargets && worst ? (
              Math.abs(worst.drift_pct!) <= 5 ? (
                <>Your mix is close to plan: every bucket is within <b>5 points</b> of its target. The largest is <b>{largest.label}</b> at {pct(largest.actual_pct, 0)}.</>
              ) : (
                <>
                  <b>{worst.label}</b> is {pct(worst.actual_pct, 0)} of your assets, <b className="neg">{Math.abs(worst.drift_pct!).toFixed(1)} points {worst.drift_pct! > 0 ? "above" : "below"}</b> its {pct(worst.target_pct, 0)} target
                  {worst.rebalance_amount != null && <>. Getting back on plan means {worst.rebalance_amount > 0 ? "adding" : "moving out"} about <b>{inr(Math.abs(worst.rebalance_amount))}</b></>}.
                </>
              )
            ) : (
              <>
                <b>{largest.label}</b> is your biggest bucket at <b>{pct(largest.actual_pct, 0)}</b> of tracked assets. Set targets to see how far each bucket is from your plan.
              </>
            )
          ) : null
        }
        facts={[
          rev.data && { label: "Tracked assets", value: inr(rev.data.tracked_assets) },
          hasTargets && { label: "Buckets off by more than 5 pts", value: String(offTrack.length), tone: offTrack.length ? "warn" : "pos" },
          rows.length > 0 && { label: "Buckets", value: String(rows.length) },
        ]}
      />
      <div className="grid g-3">
        <StatTile breakdown={listBd("Tracked assets, by bucket", rows.map((r) => ({ label: r.label, amount: r.value, note: r.target_pct != null ? `${pct(r.actual_pct, 0)} vs target ${pct(r.target_pct, 0)}` : pct(r.actual_pct, 0) })), rev.data?.tracked_assets, "Receivables and insurance cover are left out.")} icon={Layers} tone="ink" label="Tracked assets" value={inr(rev.data?.tracked_assets)} sub="Excludes receivables and insurance cover" />
        <StatTile
          icon={Crosshair}
          tone={rev.data?.targets_total != null && Math.abs(rev.data.targets_total - 100) > 0.01 ? "warn" : "olive"}
          label="Targets add up to"
          value={rev.data?.targets_total != null ? pct(rev.data.targets_total, 0) : "Not set"}
          sub={rev.data?.targets_total != null && Math.abs(rev.data.targets_total - 100) > 0.01 ? "Should be exactly 100%" : "Good: a complete plan"}
          ring={rev.data?.targets_total != null ? { value: rev.data.targets_total, label: "Targets total" } : undefined}
        />
        <StatTile breakdown={hasTargets ? { title: "Drift from target", lines: rows.filter((r) => r.drift_pct != null).map((r) => ({ label: r.label, value: r.drift_pct ?? 0, op: "" as const, plain: true, note: r.rebalance_amount ? `${r.rebalance_amount > 0 ? "add" : "trim"} ${inr(Math.abs(r.rebalance_amount))}` : undefined, tone: Math.abs(r.drift_pct ?? 0) > 5 ? ("neg" as const) : undefined })), foot: "Points = actual % − target %. Over 5 points is worth rebalancing." } : null} icon={PieIcon} tone={maxDrift > 5 ? "warn" : "teal"} label="Largest drift" value={hasTargets ? `${maxDrift.toFixed(1)} pts` : "—"} sub={worst && hasTargets ? `${worst.label} vs its target` : "Percentage points from target"} />
      </div>
      {!hasTargets && !rev.loading && <div className="section"><Alert tone="info">Set a target percentage for each bucket to see drift and rebalancing amounts.</Alert></div>}
      <div className="grid g-main section">
        <ChartCard title="Actual vs target" subtitle="Share of tracked assets, %">
          {rows.length ? (
            <>
              <div className="chart-box" style={{ height: 300 }}>
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
                    <CartesianGrid stroke={GRID} vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: AXIS.fill }} tickLine={false} axisLine={{ stroke: GRID }} interval={0} angle={-20} textAnchor="end" height={60} />
                    <YAxis tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11.5, fill: AXIS.fill }} tickLine={false} axisLine={false} width={44} />
                    <Tooltip cursor={{ fill: "rgba(23,43,58,0.04)" }} content={<ChartTooltip valueFormatter={(v) => pct(v)} />} />
                    <Bar dataKey="actual" name="Actual" fill={SERIES[0]} radius={[3, 3, 0, 0]} maxBarSize={22} />
                    {hasTargets && <Bar dataKey="target" name="Target" fill={INK} radius={[3, 3, 0, 0]} maxBarSize={22} />}
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <Legend items={[{ label: "Actual", color: SERIES[0] }, ...(hasTargets ? [{ label: "Target", color: INK }] : [])]} />
            </>
          ) : (
            <EmptyState title="No assets recorded" />
          )}
        </ChartCard>
        {hasTargets ? (
          <ChartCard title="What it takes to rebalance" subtitle="Rupees to add (right) or move out (left) to hit each target" footer={<>You do not have to sell: pointing new SIPs at the &quot;Add&quot; buckets closes the gap over time.</>}>
            <DivergingBars
              posLabel="Add"
              negLabel="Trim"
              zeroLabel="On target"
              rows={rows
                .filter((r) => r.rebalance_amount != null)
                .sort((a, b) => (b.rebalance_amount ?? 0) - (a.rebalance_amount ?? 0))
                .map((r) => ({ key: r.bucket, label: r.label, sub: `${pct(r.actual_pct, 0)} now · target ${pct(r.target_pct, 0)}`, value: r.rebalance_amount ?? 0 }))}
            />
          </ChartCard>
        ) : (
          <ChartCard title="Current allocation">
            <DonutChart data={rows.map((r) => ({ key: r.bucket, label: r.label, value: r.value }))} centerLabel="Tracked" loading={rev.loading} />
          </ChartCard>
        )}
      </div>
      <More title="Targets, one by one" hint="Value, share, target and gap for each type. Change a target here.">
      <section className="card">
        <DataTable
          rows={rows.map((r, i) => ({ ...r, id: i }))}
          loading={rev.loading}
          empty={<EmptyState title="Nothing to compare yet" compact />}
          columns={[
            { key: "label", header: "Bucket", render: (r) => <span className="cell-main">{r.label}</span> },
            { key: "value", header: "Value", align: "right", render: (r) => inr(r.value) },
            { key: "actual_pct", header: "Actual", align: "right", render: (r) => pct(r.actual_pct) },
            { key: "target_pct", header: "Target", align: "right", render: (r) => pct(r.target_pct) },
            { key: "drift_pct", header: "Drift", align: "right", render: (r) => (r.drift_pct == null ? "—" : <span className={Math.abs(r.drift_pct) > 5 ? "neg" : ""}>{r.drift_pct > 0 ? "+" : ""}{r.drift_pct.toFixed(1)} pts</span>) },
            { key: "rebalance_amount", header: "To reach target", align: "right", render: (r) => (r.rebalance_amount == null ? "—" : <CurrencyDisplay value={r.rebalance_amount} signed />) },
            { key: "actions", header: "", align: "right", render: (r) => { const t = raw(r.bucket); return t ? <RowActions onEdit={() => ed.edit(t)} onDelete={() => ed.remove(t)} /> : <button className="btn sm" onClick={() => ed.create({ bucket: r.bucket })}>Set target</button>; } },
          ]}
        />
      </section>
      </More>
      {ed.element}
    </>
  );
}
