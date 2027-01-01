"use client";
import { Plus, Target } from "lucide-react";
import { Insight, joinList } from "@/components/Insight";
import { DataTable } from "@/components/DataTable";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { CurrencyDisplay, EmptyState, PageHeader, ProgressIndicator } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtMonth, inr, pct } from "@/lib/format";
import { monthState, useGlobalMonth } from "@/lib/month";
import type { MonthSummary, Row } from "@/lib/types";

type BudgetData = { month: string; rows: { id: number; category: string; scope: string; budget: number; actual: number; remaining: number; utilisation_pct: number | null }[]; totals: { budget: number; actual: number; remaining: number; utilisation_pct: number | null } };

/** v29.28: budgets only, for the month in the month bar. Goals have their own page under Plan Ahead. */
export default function BudgetsPage() {
  const [month] = useGlobalMonth();
  const budgetsRaw = useApi<Row[]>("/api/budgets");
  const b = useApi<BudgetData>(`/api/analytics/budgets?month=${month}`);
  const ms = useApi<MonthSummary>(`/api/analytics/month-summary?month=${month}`);
  const bEd = useResourceEditor("budgets", (r) => String(r.category));
  const rawBudget = (id: number) => (budgetsRaw.data ?? []).find((r) => r.id === id);
  const name = fmtMonth(month, true);
  const state = monthState(month);
  const days = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  const elapsed = state === "current" ? (new Date().getDate() / days) * 100 : state === "past" ? 100 : 0;
  const t = b.data?.totals;
  const util = t?.utilisation_pct;
  const over = (b.data?.rows ?? []).filter((r) => r.remaining < -0.5);
  const unbudgeted = ms.data && t ? ms.data.expenses - t.actual : 0;

  return (
    <>
      <PageHeader
        title="Budgets"
        description="A monthly limit for each kind of spending, and how much of it is left."
        actions={<button className="btn primary" onClick={() => bEd.create()}><Plus size={15} /> Add budget</button>}
      />
      <Insight
        loading={b.loading && !b.data}
        icon={Target}
        eyebrow={name}
        tone={over.length ? "warn" : "teal"}
        headline={
          !b.data?.rows.length || !t ? null : over.length ? (
            <><span className="neg">{joinList(over.slice(0, 3).map((r) => r.category))} {over.length === 1 ? "is" : "are"} over the limit</span>. In all you used <b>{inr(t.actual)}</b> of {inr(t.budget)}.</>
          ) : state === "current" ? (
            <><b>{inr(t.remaining)}</b> is left to spend. {(util ?? 0) <= elapsed ? "You are on pace" : "Spending is running ahead of the month"}: {pct(util, 0)} used with {pct(elapsed, 0)} of the month gone.</>
          ) : state === "future" ? <>You plan to spend up to <b>{inr(t.budget)}</b> across {b.data.rows.length} limits.</> : <>Every budget stayed within its limit. <b>{inr(t.remaining)}</b> was left.</>
        }
        facts={[unbudgeted > 0.5 && { label: "Spent with no budget set", value: inr(unbudgeted) }]}
      />
      <section className="card">
        <DataTable
          rows={b.data?.rows}
          loading={b.loading}
          empty={<EmptyState title="No budgets set" description="Add a monthly budget for any expense category." compact action={<button className="btn sm" onClick={() => bEd.create()}>Add budget</button>} />}
          columns={[
            { key: "category", header: "Category", render: (r) => <div><div className="cell-main">{r.category}</div></div> },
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
      {bEd.element}
    </>
  );
}
