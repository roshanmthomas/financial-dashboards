"use client";
import { calcBd, listBd } from "@/lib/breakdowns";
import { useGlobalMonth } from "@/lib/month";
import { Flag, Gauge, Plus, Target, Wallet, PiggyBank } from "lucide-react";
import { Insight, joinList } from "@/components/Insight";
import { Ring, StatTile } from "@/components/visuals";
import { useState } from "react";
import Link from "next/link";
import { HBarChart } from "@/components/charts";
import { DataTable } from "@/components/DataTable";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { ChartCard, CurrencyDisplay, EmptyState, PageHeader, ProgressIndicator, SectionTitle, StatusBadge } from "@/components/ui";
import { mutate, useApi } from "@/lib/api";
import { toast } from "@/components/Toast";
import { AnimeGoalCard } from "@/components/anime/Anime";
import { fmtDate, fmtMonth, inr, monthKey, pct, shiftMonth } from "@/lib/format";
import type { MonthSummary, Row } from "@/lib/types";

type BudgetData = { month: string; rows: { id: number; category: string; scope: string; budget: number; actual: number; remaining: number; utilisation_pct: number | null }[]; totals: { budget: number; actual: number; remaining: number; utilisation_pct: number | null } };

export default function GoalsBudgetsPage() {
  const goals = useApi<Row[]>("/api/goals");
  const accounts = useApi<Row[]>("/api/accounts");
  const budgetsRaw = useApi<Row[]>("/api/budgets");
  const [month, setMonth] = useGlobalMonth();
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
  const closedGoals = (goals.data ?? []).filter((g) => g.archived);
  const [showClosed, setShowClosed] = useState(false);
  const rawBudget = (id: number) => (budgetsRaw.data ?? []).find((r) => r.id === id);
  // How far through the selected month we are: budgets are judged against this pace.
  const today = new Date();
  const isCurrent = month === monthKey();
  const daysIn = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  const elapsed = isCurrent ? (today.getDate() / daysIn) * 100 : month < monthKey() ? 100 : 0;
  const over = (b.data?.rows ?? []).filter((r) => r.remaining < -0.5);
  // v29.25: paused goals and goals without an amount yet stay out of the totals
  const counted = live.filter((g) => !g.paused && Number(g.target_amount) > 0);
  const goalTarget = counted.reduce((t, g) => t + Number(g.target_amount), 0);
  const goalSaved = counted.reduce((t, g) => t + Math.min(saved(g), Number(g.target_amount)), 0);
  const goalPct = goalTarget > 0 ? (goalSaved / goalTarget) * 100 : null;
  const util = b.data?.totals.utilisation_pct;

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
      <Insight
        loading={(goals.loading || b.loading) && !goals.data}
        icon={Target}
        tone={over.length ? "warn" : "teal"}
        headline={
          live.length || b.data?.rows.length ? (
            <>
              {goalPct != null && (
                <>
                  You have saved <b>{pct(goalPct, 0)}</b> of what your {live.length === 1 ? "goal needs" : `${live.length} goals need`}
                  {b.data?.rows.length ? ". " : "."}
                </>
              )}
              {b.data?.rows.length ? (
                over.length ? (
                  <>
                    <span className="neg">{joinList(over.slice(0, 3).map((r) => r.category))} {over.length === 1 ? "is" : "are"} over budget</span> for {fmtMonth(month, true)}.
                  </>
                ) : util != null && isCurrent ? (
                  <>
                    {util <= elapsed ? "Spending is on pace" : "Spending is running ahead of the month"}: <b>{pct(util, 0)}</b> of budget used with {pct(elapsed, 0)} of {fmtMonth(month, true).split(" ")[0]} gone.
                  </>
                ) : (
                  <>Every budget stayed within its limit in {fmtMonth(month, true)}.</>
                )
              ) : null}
            </>
          ) : null
        }
        facts={[
          goalTarget > 0 && { label: "Saved for goals", value: `${inr(goalSaved)} of ${inr(goalTarget)}` },
          b.data && b.data.totals.budget > 0 && { label: "Budget left", value: inr(b.data.totals.remaining), tone: b.data.totals.remaining < 0 ? "neg" : "pos" },
          ms.data && { label: "All spending this month", value: inr(ms.data.expenses) },
        ]}
      />
      <SectionTitle
        title="Financial goals"
        eyebrow={`${live.length} active`}
        action={closedGoals.length ? <button className="btn sm ghost" onClick={() => setShowClosed((v) => !v)}>{showClosed ? "Hide" : "Show"} {closedGoals.length} closed</button> : undefined}
      />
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
          if (g.target_date && target > 0 && s < target) {
            const end = new Date(String(g.target_date));
            const now = new Date();
            const months = (end.getFullYear() - now.getFullYear()) * 12 + (end.getMonth() - now.getMonth());
            monthly = months > 0 ? (target - s) / months : null;
          }
          const passed = !!g.target_date && new Date(String(g.target_date)) < new Date() && s < target;
          const status = g.paused ? ["Paused", "warning"] : !(target > 0) ? ["Amount not set", "warning"] : s >= target ? ["Reached", "positive"] : passed ? ["Date passed", "negative"] : g.target_date ? ["In progress", "info"] : ["No target date", ""];
          if (g.paused) monthly = null;
          return (
            <AnimeGoalCard className="card-pad" key={g.id}>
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
              <div className="flex between mt-2" style={{ alignItems: "center", gap: 12 }}>
                <div>
                  <div className="kpi-value num" style={{ fontSize: 24 }}>{inr(s)}</div>
                  <div className="muted small">{target > 0 ? <>saved of {inr(target)}</> : "saved · amount not set yet"}</div>
                </div>
                <Ring value={prog} tone={prog != null && prog >= 100 ? "teal" : "olive"} size={64} stroke={7} label={`${g.name} progress`} center={prog != null ? `${Math.round(Math.min(prog, 999))}%` : "—"} />
              </div>
              <div className="goal-meta">
                <span>{target > 0 ? <>Remaining <b className="num">{inr(Math.max(0, target - s))}</b></> : <Link href="/plan">Set it on Plan</Link>}</span>
                <StatusBadge label={status[0]} tone={status[1]} />
              </div>
              <div className="flex between small muted" style={{ marginTop: 10, paddingTop: 8, borderTop: "1px solid var(--border)", gap: 8 }}>
                <span>
                  {g.linked_account_id ? `From ${String((accounts.data ?? []).find((x) => x.id === g.linked_account_id)?.name ?? "linked account")}` : "Updated by hand"}
                  {monthly ? <> · <b className="num">{inr(monthly)}</b>/month needed</> : null}
                </span>
                <span className="flex" style={{ gap: 10 }}>
                  {g.paused ? (
                    <button className="link-btn" onClick={async () => { await mutate(`/api/goals/${g.id}/resume`, "POST"); toast(`${String(g.name)} resumed`); }}>Resume</button>
                  ) : (
                    <button className="link-btn" title="Keep the goal and its savings, but stop counting it in what goals need each month" onClick={async () => { await mutate(`/api/goals/${g.id}/pause`, "POST"); toast(`${String(g.name)} paused`); }}>Pause</button>
                  )}
                  <button className="link-btn" onClick={async () => { await mutate(`/api/goals/${g.id}`, "PATCH", { archived: true }); toast(`${String(g.name)} closed`); }}>Close goal</button>
                </span>
              </div>
            </AnimeGoalCard>
          );
        })}
      </div>
      {showClosed && closedGoals.length > 0 && (
        <div className="card section">
          <div className="dt-cards">
            {closedGoals.map((g) => (
              <div className="dt-card flex between" key={g.id} style={{ gap: 10 }}>
                <div>
                  <div className="cell-main">{String(g.name)}</div>
                  <div className="cell-sub">Closed · target {Number(g.target_amount) > 0 ? inr(Number(g.target_amount)) : "not set"}</div>
                </div>
                <button className="btn sm" onClick={async () => { await mutate(`/api/goals/${g.id}`, "PATCH", { archived: false }); toast(`${String(g.name)} reopened`); }}>Reopen</button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex between wrap section" style={{ marginTop: 28 }}>
        <h3 style={{ fontSize: 15 }}>Monthly budgets</h3>
        <div className="flex">
          <button className="btn sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
          <strong key={month} className="month-flip" style={{ minWidth: 120, textAlign: "center" }}>{fmtMonth(month, true)}</strong>
          <button className="btn sm" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">›</button>
        </div>
      </div>
      <div className="grid g-4 mt-1">
        <StatTile breakdown={b.data ? listBd("Total budget", b.data.rows.map((r) => ({ label: r.category, amount: r.budget })), b.data.totals.budget) : null} icon={Wallet} tone="ink" label="Total budget" value={inr(b.data?.totals.budget)} sub={`${b.data?.rows.length ?? 0} categories`} />
        <StatTile breakdown={b.data ? listBd("Spent in budgeted categories", b.data.rows.map((r) => ({ label: r.category, amount: r.actual, note: `of ${inr(r.budget)}` })), b.data.totals.actual, `All spending this month: ${inr(ms.data?.expenses ?? 0)}`) : null} icon={Flag} tone="ochre" label="Spent in budgeted categories" value={inr(b.data?.totals.actual)} sub={`All expenses this month ${inr(ms.data?.expenses)}`} />
        <StatTile breakdown={b.data ? listBd("Left to spend, per budget", b.data.rows.map((r) => ({ label: r.category, amount: r.remaining })), b.data.totals.remaining, "Budget − spent, per category. Negative = over the limit.") : null} icon={PiggyBank} tone={(b.data?.totals.remaining ?? 0) < 0 ? "neg" : "teal"} label="Left to spend" value={<CurrencyDisplay value={b.data?.totals.remaining} colored />} sub={over.length ? `${over.length} over limit` : "No category over its limit"} />
        <StatTile breakdown={b.data ? calcBd("Budget used", [{ label: "Spent in budgeted categories", value: b.data.totals.actual, op: "" }, { label: "Total budget", value: b.data.totals.budget, op: "÷" }], { label: "Used", value: util, pct: true }, { noBars: true, foot: isCurrent ? `${pct(elapsed, 0)} of the month has gone.` : undefined }) : null}
          icon={Gauge}
          tone={(util ?? 0) > 100 ? "neg" : (util ?? 0) > elapsed + 10 ? "warn" : "teal"}
          label="Budget used"
          value={pct(util, 0)}
          sub={isCurrent ? `Line marks today: ${pct(elapsed, 0)} of the month gone` : undefined}
          meter={{ value: util, label: "Share of budget used", markers: isCurrent ? [Math.round(elapsed)] : undefined }}
        />
      </div>
      <div className="grid g-main section">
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
        <ChartCard title="Category Breakdown" subtitle={`All expenses, ${fmtMonth(month, true)}`}>
          <HBarChart data={(ms.data?.categories ?? []).map((c) => ({ label: c.category, value: c.amount }))} loading={ms.loading} emptyTitle="No expenses this month" />
        </ChartCard>
      </div>
      {gEd.element}
      {bEd.element}
    </>
  );
}
