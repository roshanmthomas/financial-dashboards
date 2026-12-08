"use client";
import { calcBd, listBd } from "@/lib/breakdowns";
import { ArrowDownCircle, ArrowUpCircle, Flag, PiggyBank, Target } from "lucide-react";
import { Insight } from "@/components/Insight";
import { StatTile } from "@/components/visuals";
import Link from "next/link";
import { useMemo } from "react";
import { DataTable } from "@/components/DataTable";
import { Alert, ChartCard, CurrencyDisplay, EmptyState, PageHeader, ProgressIndicator, StatLine, StatusBadge } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr, pct } from "@/lib/format";
import type { CashflowMonth, LoanRow, Row, SipSummary } from "@/lib/types";

export default function PlanPage() {
  const goals = useApi<Row[]>("/api/goals");
  const accounts = useApi<Row[]>("/api/accounts");
  const cf = useApi<CashflowMonth[]>("/api/analytics/cashflow?months=4");
  const sips = useApi<SipSummary>("/api/analytics/sips");
  const loans = useApi<LoanRow[]>("/api/analytics/loans");

  const complete = (cf.data ?? []).slice(0, -1).filter((m) => m.txn_count > 0);
  const avgIncome = complete.length ? complete.reduce((s, m) => s + m.income, 0) / complete.length : null;
  const avgExp = complete.length ? complete.reduce((s, m) => s + m.expenses, 0) / complete.length : null;
  const capacity = complete.length ? complete.reduce((s, m) => s + m.savings, 0) / complete.length : null;
  const emis = (loans.data ?? []).filter((l) => l.status === "active").reduce((s, l) => s + l.emi_amount, 0);

  const rows = useMemo(() => {
    const now = new Date();
    return (goals.data ?? [])
      .filter((g) => !g.archived)
      .map((g) => {
        const linked = g.linked_account_id ? (accounts.data ?? []).find((a) => a.id === g.linked_account_id) : null;
        const saved = linked ? Number(linked.current_balance) : Number(g.current_amount ?? 0);
        const target = Number(g.target_amount);
        const remaining = Math.max(target - saved, 0);
        let months: number | null = null;
        if (g.target_date) {
          const d = new Date(String(g.target_date));
          months = (d.getFullYear() - now.getFullYear()) * 12 + (d.getMonth() - now.getMonth());
        }
        const required = remaining <= 0 ? 0 : months && months > 0 ? remaining / months : null;
        return { id: g.id, name: String(g.name), priority: String(g.priority), target_date: g.target_date as string | null, saved, target, remaining, months, required, progress: target ? (saved / target) * 100 : null };
      })
      .sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.priority] ?? 3) - ({ high: 0, medium: 1, low: 2 }[b.priority] ?? 3));
  }, [goals.data, accounts.data]);

  const totalRequired = rows.reduce((s, r) => s + (r.required ?? 0), 0);
  let running = 0;
  const withStatus = rows.map((r) => {
    running += r.required ?? 0;
    const status = r.remaining <= 0 ? "reached" : r.required == null ? (r.months != null && r.months <= 0 ? "past" : "no_date") : capacity == null ? "unknown" : running <= capacity ? "on_track" : "shortfall";
    return { ...r, cumulative: running, status };
  });

  return (
    <>
      <PageHeader title="Plan" description="How your goals line up against what you actually save each month. Capacity uses the average of your last complete months of real transactions." />
      <Insight
        loading={(goals.loading || cf.loading) && !goals.data}
        icon={Target}
        tone={capacity != null && totalRequired > capacity ? "warn" : "teal"}
        eyebrow="Your plan in one line"
        headline={
          rows.length && capacity != null ? (
            totalRequired <= capacity ? (
              <>
                Your goals need <b>{inr(totalRequired)}</b> a month and you have been putting away <b className="pos">{inr(capacity)}</b>, so every dated goal is fundable with <b>{inr(capacity - totalRequired)}</b> to spare.
              </>
            ) : (
              <>
                Your goals need <b>{inr(totalRequired)}</b> a month but you have been putting away <b>{inr(capacity)}</b>, a gap of <b className="neg">{inr(totalRequired - capacity)}</b>. Lower-priority goals are the first to slip.
              </>
            )
          ) : rows.length ? (
            <>Record a full month of income and spending to see whether your goals are fundable.</>
          ) : goals.data ? (
            <>Add a goal with a target date to see how much you need to set aside each month.</>
          ) : null
        }
        facts={[
          withStatus.filter((r) => r.status === "on_track" || r.status === "reached").length > 0 && { label: "On track or reached", value: `${withStatus.filter((r) => r.status === "on_track" || r.status === "reached").length} of ${rows.length}`, tone: "pos" },
          withStatus.some((r) => r.status === "shortfall") && { label: "Short of funds", value: String(withStatus.filter((r) => r.status === "shortfall").length), tone: "warn" },
          emis > 0 && { label: "EMIs already committed", value: `${inr(emis)}/mo` },
        ]}
      />
      <div className="grid g-4">
        <StatTile breakdown={avgIncome != null ? calcBd("Average monthly income", complete.map((m) => ({ label: fmtMonth(m.month), value: m.income, op: "" as const })), { label: `Average of ${complete.length}`, value: avgIncome }, { formula: "Sum of complete months ÷ number of months" }) : null} icon={ArrowDownCircle} tone="teal" label="Average monthly income" value={inr(avgIncome)} sub={complete.length ? `Last ${complete.length} complete month(s)` : "No complete months yet"} />
        <StatTile breakdown={avgExp != null ? calcBd("Average monthly spending", complete.map((m) => ({ label: fmtMonth(m.month), value: m.expenses, op: "" as const })), { label: `Average of ${complete.length}`, value: avgExp }, { formula: "Sum of complete months ÷ number of months" }) : null} icon={ArrowUpCircle} tone="ochre" label="Average monthly spending" value={inr(avgExp)} sub={avgIncome && avgExp != null ? `${pct((avgExp / avgIncome) * 100, 0)} of income` : undefined} />
        <StatTile breakdown={capacity != null ? calcBd("What you can put away", complete.map((m) => ({ label: fmtMonth(m.month), value: m.savings, op: "" as const })), { label: `Average of ${complete.length}`, value: capacity }, { formula: "Saved = invested + loan principal + kept in the bank" }) : null} icon={PiggyBank} tone="olive" label="What you can put away" value={<CurrencyDisplay value={capacity} colored />} sub="Savings + investments, monthly" />
        <StatTile breakdown={listBd("Needed each month, per goal", rows.filter((r) => (r.required ?? 0) > 0).map((r) => ({ label: r.name, amount: r.required ?? 0, note: `${inr(r.remaining)} over ${r.months} month(s)` })), totalRequired, capacity != null ? `You put away about ${inr(capacity)} a month.` : undefined)}
          icon={Flag}
          tone={capacity != null && totalRequired > capacity ? "warn" : "teal"}
          label="Needed for goals"
          value={inr(totalRequired)}
          sub={capacity != null ? (totalRequired <= capacity ? "Within what you put away" : `Short by ${inr(totalRequired - capacity)}`) : undefined}
          ring={capacity && capacity > 0 ? { value: (totalRequired / capacity) * 100, label: "Goals need this share of what you put away" } : undefined}
        />
      </div>
      {capacity == null && <div className="section"><Alert tone="info">Record at least one full month of transactions to compare goals with your saving capacity.</Alert></div>}
      <div className="grid g-main section">
        <section className="card">
          <div className="card-head" style={{ paddingBottom: 12 }}>
            <div><h3>Goal funding plan</h3><p>Funded in priority order from your monthly capacity</p></div>
            <Link className="btn sm" href="/budgets">Manage goals</Link>
          </div>
          <DataTable
            rows={withStatus}
            loading={goals.loading}
            empty={<EmptyState icon={Flag} title="No goals yet" description="Add goals on the Goals & Budgets page." action={<Link className="btn sm primary" href="/budgets">Add a goal</Link>} />}
            columns={[
              { key: "name", header: "Goal", render: (r) => <div><div className="cell-main">{r.name}</div><div className="cell-sub">{r.priority} priority · {fmtDate(r.target_date)}</div></div> },
              { key: "progress", header: "Progress", width: 140, render: (r) => <div style={{ minWidth: 100 }}><ProgressIndicator value={r.progress} tone="gold" /><div className="small muted">{pct(r.progress, 0)}</div></div> },
              { key: "remaining", header: "Remaining", align: "right", render: (r) => inr(r.remaining) },
              { key: "months", header: "Months left", align: "right", render: (r) => (r.months == null ? "—" : String(Math.max(r.months, 0))) },
              { key: "required", header: "Needed / month", align: "right", render: (r) => (r.required == null ? "—" : inr(r.required)) },
              {
                key: "status",
                header: "Status",
                render: (r) =>
                  ({
                    reached: <StatusBadge label="Reached" tone="positive" />,
                    on_track: <StatusBadge label="Fundable" tone="positive" />,
                    shortfall: <StatusBadge label="Shortfall" tone="negative" />,
                    no_date: <StatusBadge label="No target date" tone="" />,
                    past: <StatusBadge label="Date passed" tone="warning" />,
                    unknown: <StatusBadge label="Needs data" tone="" />,
                  })[r.status],
              },
            ]}
          />
        </section>
        <ChartCard title="Committed monthly outflows" subtitle="Fixed commitments already scheduled">
          <div className="stat-list">
            <StatLine label="SIP commitments" value={inr(sips.data?.monthly_total)} />
            <StatLine label="Loan EMIs" value={inr(emis)} />
            <StatLine total label="Total commitments" value={inr((sips.data?.monthly_total ?? 0) + emis)} />
          </div>
          {complete.length > 0 && (
            <p className="muted small" style={{ marginBottom: 0 }}>
              Based on {complete.map((m) => fmtMonth(m.month)).join(", ")}.
            </p>
          )}
        </ChartCard>
      </div>
    </>
  );
}
