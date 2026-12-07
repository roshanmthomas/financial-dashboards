"use client";
import { Flag, Plus } from "lucide-react";
import { useState } from "react";
import { HBarChart } from "@/components/charts";
import { DataTable } from "@/components/DataTable";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { ChartCard, CurrencyDisplay, EmptyState, MiniKPI, PageHeader, ProgressIndicator, SectionTitle, StatusBadge } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr, monthKey, pct, shiftMonth } from "@/lib/format";
import type { MonthSummary, Row } from "@/lib/types";

type BudgetData = { month: string; rows: { id: number; category: string; scope: string; budget: number; actual: number; remaining: number; utilisation_pct: number | null }[]; totals: { budget: number; actual: number; remaining: number; utilisation_pct: number | null } };

export default function GoalsBudgetsPage() {
  const goals = useApi<Row[]>("/api/goals");
  const accounts = useApi<Row[]>("/api/accounts");
  const budgetsRaw = useApi<Row[]>("/api/budgets");
  const [month, setMonth] = useState(monthKey());
  const b = useApi<BudgetData>(`/api/analytics/budgets?month=${month}`);
  const ms = useApi<MonthSummary>(`/api/analytics/month-summary?month=${month}`);
  const gEd = useResourceEditor("goals");
  const bEd = useResourceEditor("budgets", (r) => String(r.category));
  const saved = (g: Row) => {
    if (g.linked_account_id) {
      const a = (accounts.data ?? []).find((x) => x.id === g.linked_account_id);
      if (a) return Number(a.current_balance);
    }
    return Number(g.current_amount ?? 0);
  };
  const live = (goals.data ?? []).filter((g) => !g.archived);
  const rawBudget = (id: number) => (budgetsRaw.data ?? []).find((r) => r.id === id);

  return (
    <>
      <PageHeader
        title="Goals & Budgets"
        description="Track progress towards goals and compare monthly spending with your limits."
        actions={
          <>
            <button className="btn" onClick={() => bEd.create()}><Plus size={15} /> Add budget</button>
            <button className="btn primary" onClick={() => gEd.create()}><Plus size={15} /> Add goal</button>
          </>
        }
      />
      <SectionTitle title="Financial goals" eyebrow={`${live.length} active`} />
      {!goals.loading && !live.length && (
        <div className="card">
          <EmptyState icon={Flag} title="No goals yet" description="Add goals like an emergency fund, a home down payment or education." action={<button className="btn sm primary" onClick={() => gEd.create()}>Add goal</button>} />
        </div>
      )}
      <div className="grid g-3">
        {live.map((g) => {
          const s = saved(g);
          const target = Number(g.target_amount);
          const prog = target > 0 ? (s / target) * 100 : null;
          let monthly: number | null = null;
          if (g.target_date && s < target) {
            const end = new Date(String(g.target_date));
            const now = new Date();
            const months = (end.getFullYear() - now.getFullYear()) * 12 + (end.getMonth() - now.getMonth());
            monthly = months > 0 ? (target - s) / months : null;
          }
          return (
            <div className="card card-pad" key={g.id}>
              <div className="flex between">
                <div>
                  <div className="cell-main">{String(g.name)}</div>
                  <div className="cell-sub">Target {fmtDate(g.target_date as string | null)}</div>
                </div>
                <div className="flex" style={{ gap: 2 }}>
                  <StatusBadge label={`${String(g.priority)} priority`} tone={g.priority === "high" ? "gold" : ""} />
                  <RowActions onEdit={() => gEd.edit(g)} onDelete={() => gEd.remove(g)} />
                </div>
              </div>
              <div className="flex between mt-2" style={{ alignItems: "baseline" }}>
                <span className="kpi-value sm num">{inr(s)}</span>
                <span className="muted small">of {inr(target)}</span>
              </div>
              <div className="mt-1">
                <ProgressIndicator value={prog} tone={prog != null && prog >= 100 ? "teal" : "gold"} label={`${g.name} progress`} />
              </div>
              <div className="flex between small muted" style={{ marginTop: 6 }}>
                <span>{pct(prog, 0)} achieved{g.linked_account_id ? " · linked account" : ""}</span>
                <span>{monthly ? `${inr(monthly)}/month needed` : s >= target ? "Goal reached" : ""}</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex between wrap section" style={{ marginTop: 28 }}>
        <h3 style={{ fontSize: 15 }}>Monthly budgets</h3>
        <div className="flex">
          <button className="btn sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
          <strong style={{ minWidth: 120, textAlign: "center" }}>{fmtMonth(month, true)}</strong>
          <button className="btn sm" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">›</button>
        </div>
      </div>
      <div className="grid g-4 mt-1">
        <MiniKPI label="Total budget" value={inr(b.data?.totals.budget)} />
        <MiniKPI label="Spent (budgeted categories)" value={inr(b.data?.totals.actual)} />
        <MiniKPI label="Remaining" value={<CurrencyDisplay value={b.data?.totals.remaining} colored />} />
        <MiniKPI label="Utilisation" value={pct(b.data?.totals.utilisation_pct)} sub={`All expenses this month ${inr(ms.data?.expenses)}`} />
      </div>
      <div className="grid g-main section">
        <section className="card">
          <DataTable
            rows={b.data?.rows}
            loading={b.loading}
            empty={<EmptyState title="No budgets set" description="Add a monthly budget for any expense category." compact action={<button className="btn sm" onClick={() => bEd.create()}>Add budget</button>} />}
            columns={[
              { key: "category", header: "Category", render: (r) => <div><div className="cell-main">{r.category}</div><div className="cell-sub">{r.scope === "all" ? "All expenses" : r.scope === "shared" ? "Shared only" : "Personal only"}</div></div> },
              { key: "budget", header: "Budget", align: "right", render: (r) => inr(r.budget) },
              { key: "actual", header: "Spent", align: "right", render: (r) => inr(r.actual) },
              { key: "remaining", header: "Remaining", align: "right", render: (r) => <CurrencyDisplay value={r.remaining} colored /> },
              {
                key: "utilisation_pct",
                header: "Utilisation",
                width: 160,
                render: (r) => (
                  <div style={{ minWidth: 110 }}>
                    <ProgressIndicator value={r.utilisation_pct} tone={(r.utilisation_pct ?? 0) > 100 ? "negative" : (r.utilisation_pct ?? 0) > 85 ? "warning" : "teal"} />
                    <div className="small muted">{pct(r.utilisation_pct, 0)}</div>
                  </div>
                ),
              },
              { key: "actions", header: "", align: "right", render: (r) => (rawBudget(r.id) ? <RowActions onEdit={() => bEd.edit(rawBudget(r.id)!)} onDelete={() => bEd.remove(rawBudget(r.id)!)} /> : null) },
            ]}
          />
        </section>
        <ChartCard title="Category Breakdown" subtitle={`All expenses, ${fmtMonth(month, true)}`}>
          <HBarChart data={(ms.data?.categories ?? []).map((c) => ({ label: c.category, value: c.amount }))} loading={ms.loading} emptyTitle="No expenses this month" />
        </ChartCard>
      </div>
      {gEd.element}
      {bEd.element}
    </>
  );
}
