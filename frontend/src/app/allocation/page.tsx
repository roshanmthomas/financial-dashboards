"use client";
import { Plus } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartTooltip, DonutChart, Legend, SERIES } from "@/components/charts";
import { DataTable } from "@/components/DataTable";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { Alert, ChartCard, CurrencyDisplay, EmptyState, MiniKPI, PageHeader } from "@/components/ui";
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
  const chartData = rows.map((r) => ({ label: r.label, actual: r.actual_pct ?? 0, target: r.target_pct ?? 0 }));

  return (
    <>
      <PageHeader
        title="Investment Allocation"
        description="Your actual allocation across tracked assets compared with the targets you set."
        actions={<button className="btn primary" onClick={() => ed.create()}><Plus size={15} /> Set target</button>}
      />
      <div className="grid g-3">
        <MiniKPI label="Tracked assets" value={inr(rev.data?.tracked_assets)} sub="Excludes receivables and insurance cover" />
        <MiniKPI label="Targets total" value={rev.data?.targets_total != null ? pct(rev.data.targets_total) : "Not set"} sub={rev.data?.targets_total != null && Math.abs(rev.data.targets_total - 100) > 0.01 ? "Targets should add up to 100%" : undefined} />
        <MiniKPI label="Largest drift" value={hasTargets ? pct(maxDrift) : "—"} sub="Percentage points from target" />
      </div>
      {!hasTargets && !rev.loading && <div className="section"><Alert tone="info">Set a target percentage for each bucket to see drift and rebalancing amounts.</Alert></div>}
      <div className="grid g-main section">
        <ChartCard title="Actual vs target" subtitle="Share of tracked assets, %">
          {rows.length ? (
            <>
              <div className="chart-box" style={{ height: 300 }}>
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
                    <CartesianGrid stroke="#eeede8" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#7d898e" }} tickLine={false} axisLine={{ stroke: "#eeede8" }} interval={0} angle={-20} textAnchor="end" height={60} />
                    <YAxis tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11.5, fill: "#7d898e" }} tickLine={false} axisLine={false} width={44} />
                    <Tooltip cursor={{ fill: "rgba(23,43,58,0.04)" }} content={<ChartTooltip valueFormatter={(v) => pct(v)} />} />
                    <Bar dataKey="actual" name="Actual" fill={SERIES[1]} radius={[3, 3, 0, 0]} maxBarSize={22} />
                    {hasTargets && <Bar dataKey="target" name="Target" fill={SERIES[2]} radius={[3, 3, 0, 0]} maxBarSize={22} />}
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <Legend items={[{ label: "Actual", color: SERIES[1] }, ...(hasTargets ? [{ label: "Target", color: SERIES[2] }] : [])]} />
            </>
          ) : (
            <EmptyState title="No assets recorded" />
          )}
        </ChartCard>
        <ChartCard title="Current allocation">
          <DonutChart data={rows.map((r) => ({ key: r.bucket, label: r.label, value: r.value }))} centerLabel="Tracked" loading={rev.loading} />
        </ChartCard>
      </div>
      <section className="card section">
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
      {ed.element}
    </>
  );
}
