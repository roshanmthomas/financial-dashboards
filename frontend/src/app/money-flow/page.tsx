"use client";
import { calcBd, listBd } from "@/lib/breakdowns";
import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, CircleHelp, GitFork, PiggyBank, Scale } from "lucide-react";
import { Insight } from "@/components/Insight";
import { MoneySankey, colorOf } from "@/components/charts/MoneySankey";
import { SafeToSpendCard } from "@/components/SafeToSpend";
import { RankBars, SegmentBar, StatTile } from "@/components/visuals";
import { Alert, ChartCard, EmptyState, LoadingState, PageHeader } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtMonth, inr, pct } from "@/lib/format";
import { MonthPicker, useGlobalMonth } from "@/lib/month";
import type { Buckets, MoneyFlow } from "@/lib/money";
import { useIsPhone } from "@/lib/useMedia";
import { SERIES, OTHER } from "@/components/charts";

const BUCKET_META: Record<string, { label: string; color: string; hint: string }> = {
  needs: { label: "Needs", color: SERIES[2], hint: "Rent, bills, groceries, health, EMI interest" },
  wants: { label: "Wants", color: SERIES[1], hint: "Eating out, shopping, trips, subscriptions" },
  savings: { label: "Savings", color: SERIES[3], hint: "SIPs, RDs, EPF/PPF and loan principal" },
  unsorted: { label: "Not sorted yet", color: OTHER, hint: "Categories not set as a need or a want" },
};

export default function MoneyFlowPage() {
  const [month, setMonth] = useGlobalMonth();
  const phone = useIsPhone();
  const { data, loading, error } = useApi<MoneyFlow>(`/api/money/flow?month=${month}`);
  const buckets = useApi<Buckets>(`/api/money/buckets?month=${month}`).data;
  const gap = data?.uses.find((u) => u.key === "gap:out")?.amount ?? 0;
  // v29.20: the one monthly expense (same as Overview and Expenses). Loan interest is shown apart.
  const spent = data ? (data.spent ?? data.uses.filter((u) => ["Spending", "Leaks", "Insurance"].includes(u.group)).reduce((s, u) => s + u.amount, 0)) : 0;
  const interest = data ? data.uses.filter((u) => u.group === "Debt cost").reduce((s, u) => s + u.amount, 0) : 0;
  const saved = data ? (data.saved?.saved ?? data.uses.filter((u) => ["Investing", "Debt repaid"].includes(u.group)).reduce((s, u) => s + u.amount, 0) + data.kept) : 0;
  const empty = data && data.total_in === 0 && data.total_out === 0;

  return (
    <>
      <PageHeader
        title="Where Money Went"
        description="Every rupee that came in this month, and exactly where it went. Transfers between your own accounts and card bill payments are not counted twice."
        actions={<MonthPicker month={month} onChange={setMonth} />}
      />
      {error && <Alert tone="error">{error}</Alert>}
      {loading && !data ? (
        <LoadingState height={380} />
      ) : empty ? (
        <div className="card">
          <EmptyState
            title={`Nothing recorded for ${fmtMonth(month, true)} yet`}
            description="Add your salary with Quick add, then spends, SIPs and EMIs. Enter month-start and month-end bank balances on Month-end Close to see what wasn't recorded."
            action={<Link className="btn primary sm" href="/close">Open Month-end Close</Link>}
          />
        </div>
      ) : data ? (
        <>
          <Insight
            icon={GitFork}
            eyebrow={fmtMonth(month, true)}
            tone={gap > 0 ? "warn" : "teal"}
            headline={
              <>
                <b>{inr(data.total_in)}</b> came in. <b>{inr(spent)}</b> was spent, <b className="pos">{inr(saved)}</b> was saved, invested or used to repay debt
                {gap > 0 ? <>, and <b className="neg">{inr(gap)}</b> left your bank with no record of where it went.</> : data.from_savings > 0 ? <>, and you dipped into savings for <b className="neg">{inr(data.from_savings)}</b>.</> : "."}
              </>
            }
            facts={[
              !data.salary_recorded && { label: "Salary", value: "not recorded yet", tone: "warn" },
              data.tracked_pct !== null && { label: "Money out explained", value: pct(data.tracked_pct, 0), tone: (data.tracked_pct ?? 0) >= 95 ? "pos" : "warn" },
              data.accounts_needing_balances > 0 && { label: "Accounts needing balances", value: String(data.accounts_needing_balances), tone: "warn" },
              { label: "Kept in the bank", value: inr(data.kept) },
            ]}
          />
          <div className="grid g-4 section">
            <StatTile breakdown={listBd("Money in", data.sources.map((x) => ({ label: x.label, amount: x.amount })), data.total_in, "Income, money back from people and anything the bank shows that no row explains.")} icon={ArrowDownLeft} tone="teal" label="Money in" value={inr(data.total_in)} sub={`${data.sources.length} source${data.sources.length === 1 ? "" : "s"}`} />
            <StatTile breakdown={listBd("Spent", data.uses.filter((u) => ["Spending", "Leaks", "Insurance"].includes(u.group)).map((u) => ({ label: u.label, amount: u.amount, note: u.group })), spent, `The same monthly expense as Overview and Expenses: every spend, cards included, on the day spent.${interest > 0 ? ` Loan interest (${inr(interest)}) is part of your EMIs and shown in the flow below, not here.` : ""}`)} icon={ArrowUpRight} tone="ochre" label="Spent" value={inr(spent)} sub={data.total_in ? `${pct((100 * spent) / data.total_in, 0)} of money in` : undefined} />
            <StatTile breakdown={data.saved ? calcBd("Saved", [{ label: "Invested", value: data.saved.invested, op: "+" }, { label: "Loan principal repaid", value: data.saved.principal_repaid, op: "+" }, { label: "Kept in the bank", value: data.saved.kept, op: "+" }], { label: "Saved", value: data.saved.saved }, { formula: "Invested + loan principal + what stayed in the bank", foot: data.saved.unexplained_out ? `${inr(data.saved.unexplained_out)} left the bank with no record and is not counted as saved.` : undefined }) : null} icon={PiggyBank} tone="olive" label="Saved" value={inr(saved)} sub="Invested + loan principal + kept in the bank" />
            <StatTile breakdown={data ? { title: "Not recorded", formula: "Opening + money in − money out − closing, per bank account", lines: [{ label: "Bank balances fell by more than the rows say", value: gap, op: "" }], foot: "Add the missing rows, import a statement, or book it on Month-end close." } : null} icon={CircleHelp} tone={gap > 0 ? "neg" : "slate"} label="Not recorded" value={inr(gap)} sub={<Link href="/close">Find it on Month-end Close</Link>} />
          </div>

          <div className="section">
            <ChartCard title="The month's money, end to end" subtitle="Left: where money came from. Right: where it went. Hover a band for the amount.">
              <MoneySankey sources={data.sources} uses={data.uses} height={phone ? 460 : 440} compact={phone} maxUses={phone ? 8 : 11} />
              <SegmentBar parts={data.groups.map((g) => ({ label: g.group, value: g.amount, color: colorOf(g.group) }))} />
            </ChartCard>
          </div>

          <div className="grid g-2 section">
            <ChartCard title="Every use, largest first" subtitle="Click through to the rows behind a category on Transactions">
              <RankBars
                rows={data.uses.map((u) => ({
                  key: u.key,
                  label: u.label,
                  sub: u.note ?? u.group,
                  value: u.amount,
                  color: colorOf(u.group),
                  right: data.total_in ? <span className="muted small">{pct((100 * u.amount) / data.total_in, 0)}</span> : undefined,
                }))}
              />
            </ChartCard>
            <ChartCard title="Needs, wants and savings" subtitle="A common guide is 50 / 30 / 20 of take-home pay">
              {buckets && buckets.income > 0 ? (
                <>
                  <SegmentBar parts={buckets.buckets.map((b) => ({ label: BUCKET_META[b.bucket].label, value: b.amount, color: BUCKET_META[b.bucket].color }))} />
                  <div className="bucket-list">
                    {buckets.buckets.filter((b) => b.amount > 0 || b.target_pct).map((b) => (
                      <div key={b.bucket} className="bucket-row">
                        <span className="swatch" style={{ background: BUCKET_META[b.bucket].color }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="cell-main">
                            {BUCKET_META[b.bucket].label} <span className="muted small">{BUCKET_META[b.bucket].hint}</span>
                          </div>
                          <div className="cell-sub">{b.categories.slice(0, 4).map((c) => `${c.category} ${inr(c.amount)}`).join(" · ") || "Nothing yet"}</div>
                        </div>
                        <div style={{ textAlign: "right" }}>
                          <div className="num"><b>{inr(b.amount)}</b></div>
                          <div className="small muted">
                            {pct(b.pct_of_income, 0)} {b.target_pct ? <>· guide {b.target_pct}%</> : null}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <EmptyState title="Record income to see the split" description="The split is shown as a share of this month's money in." />
              )}
            </ChartCard>
          </div>

          <div className="section">
            <SafeToSpendCard />
          </div>
          <div className="section">
            <Alert tone="info">
              <Scale size={14} style={{ verticalAlign: -2 }} /> How this adds up: income and money back from people on the left; spends, SIPs, EMIs (split into interest and principal where recorded), money lent and anything the bank balances can&apos;t explain on the right. If more went out than came in, the difference shows as “Taken from savings”. Card spends count when you spend; paying the card bill is a transfer.
            </Alert>
          </div>
        </>
      ) : null}
    </>
  );
}
