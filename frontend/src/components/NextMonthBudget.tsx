"use client";
/**
 * v29.19: "Next month budget" tab on Expenses.
 *
 *   next month's income − monthly expense − next month's commitments = left to spend
 *
 * Monthly expense here counts every personal credit-card spend in the month it
 * was made (bank, UPI and cash spends too). Card bills, dues and every other
 * page keep following the bill's due date: nothing there changes.
 */
import Link from "next/link";
import { CalendarClock, CreditCard, PiggyBank, Wallet } from "lucide-react";
import { Explain } from "@/components/Explain";
import { calcBd, listBd } from "@/lib/breakdowns";
import { Alert, ChartCard, LoadingState, Segmented } from "@/components/ui";
import { SegmentBar, StatTile } from "@/components/visuals";
import { SERIES, OTHER } from "@/components/charts";
import { useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr } from "@/lib/format";
import { useState } from "react";

type Basis = "month" | "projected" | "average";
type Budget = {
  month: string; next_month: string;
  income: number; income_recorded: number; usual_salary: number | null; income_source: "recorded" | "usual salary" | "none";
  expense: {
    total: number; all_total: number; count: number; card_spends: number; other_spends: number; fixed_bills: number;
    fixed_items: { description: string; amount: number; date: string }[];
    by_how: { label: string; amount: number }[]; categories: { category: string; amount: number }[];
    days_gone: number; days_in_month: number; partial_month: boolean; projected: number | null; other_pages_spent: number; card_spends_counted_later: number;
  };
  expense_options: Record<Basis, number | null>;
  history: { month: string; total: number }[];
  basis: Basis;
  commitments_total: number;
  commitments: { group: string; description: string; due_date: string; amount: number; paid: boolean }[];
  commitment_groups: { group: string; total: number; count: number }[];
  friends_cover: number; friends_cover_items: { loan: string; person: string | null; amount: number }[];
  remaining: number;
};

const BASIS_LABEL: Record<Basis, string> = { month: "As spent", projected: "At this pace", average: "3-month average" };
const LINE_LABEL: Record<Basis, string> = { month: "Everyday spending", projected: "Everyday spending (at this pace)", average: "Everyday spending (3-month average)" };

export function NextMonthBudget({ month }: { month: string }) {
  const { data: b, loading, error } = useApi<Budget>(`/api/money/budget?month=${month}`);
  const [pick, setPick] = useState<Basis | null>(null);
  if (error) return <Alert tone="error">{error}</Alert>;
  if (loading && !b) return <LoadingState height={320} />;
  if (!b) return null;

  const options = (Object.keys(BASIS_LABEL) as Basis[]).filter((k) => b.expense_options[k] != null);
  const basis = pick && b.expense_options[pick] != null ? pick : b.basis;
  const expense = b.expense_options[basis] ?? 0;
  const remaining = b.income - expense - b.commitments_total + b.friends_cover;
  const nextDays = new Date(Number(b.next_month.slice(0, 4)), Number(b.next_month.slice(5, 7)), 0).getDate();
  const e = b.expense;
  const thisM = fmtMonth(b.month, true);
  const nextM = fmtMonth(b.next_month, true);
  const gap = Math.round(e.card_spends_counted_later);

  const everydayBd = listBd(
    `Everyday spending, ${thisM}`,
    e.by_how.map((h) => ({ label: h.label, amount: h.amount })),
    e.total,
    <>Card spends count on the day you spent. Spends for other people are money lent, and card bill payments are transfers: neither is counted. {e.fixed_bills > 0 ? <>Rent, premiums and bills ({inr(e.fixed_bills)}) are left out here because they come back below as next month&apos;s commitments.</> : null}</>,
  );
  const basisBd = basis === "projected"
    ? calcBd("Monthly expense at this pace", [
        { label: "Spent so far", value: e.total, op: "" },
        { label: "Days gone", value: e.days_gone, op: "÷", plain: true },
        { label: "Days in the month", value: e.days_in_month, op: "×", plain: true },
      ], { label: "Expected for the month", value: b.expense_options.projected }, { noBars: true })
    : basis === "average"
      ? listBd("3-month average", b.history.map((h) => ({ label: fmtMonth(h.month, true), amount: h.total })), b.expense_options.average, "Months with no spends recorded are left out of the average.")
      : everydayBd;
  const expenseBd = calcBd(`Monthly expense, ${thisM}`, [
    { label: "Everyday spending (bank, UPI, cash & cards)", value: e.total, op: "+" },
    { label: "Rent, premiums & bills paid", value: e.fixed_bills, op: "+" },
  ], { label: "Monthly expense", value: e.all_total }, { foot: "The same figure as Expenses and Overview. Rent, premiums and bills are planned below as next month's commitments, so only everyday spending is used for the budget." });
  const incomeBd = calcBd(`Income for ${nextM}`, [
    { label: "Recorded for next month", value: b.income_recorded, op: "+" },
    { label: "Usual salary (not recorded yet)", value: b.income_source === "usual salary" ? b.usual_salary : 0, op: "+" },
  ], { label: "Income", value: b.income }, {
    foot: <>If your salary arrives at month-end for the next month, switch that on at <Link href="/close">Month-end Close → Salary</Link>.</>,
  });
  const commitBd = listBd(`Committed in ${nextM}`,
    b.commitment_groups.map((g) => ({ label: g.group, amount: g.total, note: `${g.count} item${g.count === 1 ? "" : "s"}` })),
    b.commitments_total,
    b.friends_cover ? `People repay ${inr(b.friends_cover)} of these EMIs; that is added back.` : "Taken from your SIPs, RDs, EMIs, premiums and fixed bills. Nothing to enter.");
  const remainBd = calcBd(`Budget for ${nextM}`, [
    { label: `Income for ${nextM}`, value: b.income, op: "+" },
    { label: LINE_LABEL[basis], value: expense, op: "−" },
    { label: "SIPs, RDs, EMIs, premiums & bills", value: b.commitments_total, op: "−", tone: "neg" },
    { label: "People repaying EMIs", value: b.friends_cover, op: "+", tone: "pos" },
  ], { label: "Left for next month", value: remaining }, { formula: "Income − monthly expense − commitments" });

  return (
    <>
      <section className="card card-pad section">
        <div className="flex between wrap" style={{ gap: 16, alignItems: "flex-start" }}>
          <div style={{ minWidth: 240, maxWidth: 420 }}>
            <div className="eyebrow">Budget for {nextM}</div>
            <Explain breakdown={remainBd}><div className={`serif big-num ${remaining < 0 ? "neg" : ""}`}>{inr(remaining)}</div></Explain>
            <div className="muted small">
              {remaining > 0 ? <>About <b>{inr(remaining / nextDays)}</b> a day to spend freely in {nextM}, after spending like {thisM} and paying every commitment.</>
                : <>Spending like {thisM} plus next month&apos;s commitments is more than your income. Trim spends or skip a SIP.</>}
            </div>
            <div style={{ marginTop: 12 }}>
              <div className="muted small" style={{ marginBottom: 4 }}>Monthly expense to plan with</div>
              <Segmented options={options.map((o) => ({ value: o, label: BASIS_LABEL[o] }))} value={basis} onChange={setPick} />
            </div>
          </div>
          <div className="safe-math">
            <div className="flex between"><span>Income for {nextM}</span><Explain breakdown={incomeBd}><b className="num pos">{inr(b.income)}</b></Explain></div>
            <div className="flex between"><span>{LINE_LABEL[basis]}</span><Explain breakdown={basisBd}><b className="num">− {inr(expense)}</b></Explain></div>
            <div className="flex between"><span>SIPs, RDs, EMIs, premiums & bills</span><Explain breakdown={commitBd}><b className="num neg">− {inr(b.commitments_total)}</b></Explain></div>
            {b.friends_cover > 0 && <div className="flex between"><span>People repaying EMIs</span><Explain breakdown={listBd("People repaying EMIs", b.friends_cover_items.map((f) => ({ label: `${f.person ?? "Someone"} · ${f.loan}`, amount: f.amount })), b.friends_cover)}><b className="num pos">+ {inr(b.friends_cover)}</b></Explain></div>}
            <div className="flex between total"><span>Left for {nextM}</span><Explain breakdown={remainBd}><b className="num">{inr(remaining)}</b></Explain></div>
          </div>
        </div>
        {b.income_source === "none" && <Alert tone="warning">No income for {nextM} yet. Add your usual salary at <Link href="/close">Month-end Close → Salary</Link>.</Alert>}
      </section>

      <div className="grid g-4 section">
        <StatTile breakdown={expenseBd} icon={Wallet} tone="ochre" label="Monthly expense" value={inr(e.all_total)} sub={e.fixed_bills ? `${inr(e.total)} everyday + ${inr(e.fixed_bills)} rent & bills` : `${e.count} spends in ${thisM}, cards included`} />
        <StatTile breakdown={listBd(`Card spends, ${thisM}`, e.by_how.filter((h) => h.label !== "Bank, UPI & cash" && !h.label.startsWith("Paid by")).map((h) => ({ label: h.label, amount: h.amount })), e.card_spends, "Counted the day you swiped. The bill itself still follows its due date on Credit Cards and Upcoming Obligations.")} icon={CreditCard} tone="slate" label="Of which on cards" value={inr(e.card_spends)} sub={`${inr(e.other_spends)} by bank, UPI & cash`} />
        <StatTile breakdown={commitBd} icon={CalendarClock} tone="neg" label={`Committed in ${fmtMonth(b.next_month)}`} value={inr(b.commitments_total)} sub="SIPs, RDs, EMIs, premiums, bills" />
        <StatTile breakdown={incomeBd} icon={PiggyBank} tone="teal" label={`Income for ${fmtMonth(b.next_month)}`} value={inr(b.income)} sub={b.income_source === "usual salary" ? "Your usual salary" : b.income_source === "recorded" ? "Recorded" : "Not set"} />
      </div>

      {gap > 0 && (
        <Alert tone="info">
          On the other pages, card spends count in the month their bill is due, so {inr(gap)} of {thisM}&apos;s card spends show up there only when the bill is due. This tab counts them in {thisM}, the month you spent. To count them on the day spent everywhere, switch off &ldquo;card spends count when the bill is due&rdquo; at <Link href="/close">Month-end Close → Salary</Link>.
        </Alert>
      )}

      <div className="grid g-2 section">
        <ChartCard title="How this month's spending was paid" subtitle="Bank, UPI and cash, and each card, on the day spent">
          <SegmentBar parts={e.by_how.map((h, i) => ({ label: h.label, value: h.amount, color: h.label === "Bank, UPI & cash" ? SERIES[0] : h.label.startsWith("Paid by") ? SERIES[4] : SERIES[(i + 1) % SERIES.length] }))} />
          <p className="small" style={{ marginBottom: 0 }}>Only your own spends: anything bought for someone else is money lent (People), and card bill payments are transfers.</p>
        </ChartCard>
        <ChartCard title={`Commitments in ${nextM}`} subtitle="From what you already set up" action={<Link className="btn sm" href="/obligations">Upcoming</Link>}>
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {b.commitments.length === 0 && <tr><td className="muted">Nothing set up for {nextM}.</td></tr>}
                {b.commitments.slice(0, 12).map((c, i) => (
                  <tr key={i}>
                    <td><div className="cell-main">{c.description}</div><div className="cell-sub">{c.group} · {fmtDate(c.due_date, true)}{c.paid ? " · paid" : ""}</div></td>
                    <td className="num"><b>{inr(c.amount)}</b></td>
                  </tr>
                ))}
                {b.commitments.length > 12 && <tr><td className="muted small">{b.commitments.length - 12} more</td><td /></tr>}
              </tbody>
            </table>
          </div>
        </ChartCard>
      </div>

      {e.categories.length > 0 && (
        <div className="section">
          <ChartCard title={`Where ${thisM}'s money went`} subtitle="By category, card spends included">
            <SegmentBar parts={e.categories.slice(0, 8).map((c, i) => ({ label: c.category, value: c.amount, color: c.category === "Uncategorised" ? OTHER : SERIES[i % SERIES.length] }))} />
          </ChartCard>
        </div>
      )}
    </>
  );
}
