"use client";
import { Explain } from "@/components/Explain";
import { toPay, type Pay } from "@/components/MonthStatement";
import { calcBd, leftBd, listBd } from "@/lib/breakdowns";
import Link from "next/link";
import { CalendarRange, Gauge, HandCoins, Plus, Receipt, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { Area, AreaChart, CartesianGrid, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Insight } from "@/components/Insight";
import { openQuickAdd } from "@/components/AppShell";
import { AXIS, ChartTooltip, DonutChart, GRID, INK, Legend, OTHER, SERIES, StackedBarChart } from "@/components/charts";
import { DivergingBars, RankBars, SegmentBar, StatTile } from "@/components/visuals";
import { Alert, ChartCard, EmptyState, LoadingState, More, PageHeader, StatusBadge, Tabs, useTab } from "@/components/ui";
import { NextMonthBudget } from "@/components/NextMonthBudget";
import { ExpenseAudit } from "@/components/ExpenseAudit";
import { api, useApi } from "@/lib/api";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import type { Row } from "@/lib/types";
import { fmtDate, fmtMonth, inr, inrCompact, pct, shiftMonth } from "@/lib/format";
import { monthState, useGlobalMonth } from "@/lib/month";

type Exp = {
  month: string; previous_month: string; total: number; previous_total: number; change_pct: number | null; previous_same_period?: number; compare_label?: string; partial_month?: boolean; count: number;
  income: number; pct_of_income: number | null; per_day: number | null; projected: number | null; days_gone: number; days_in_month: number;
  categories: { category: string; amount: number; previous: number; change: number }[];
  cumulative: { day: number; this_month: number | null; last_month: number | null }[];
  by_method: { label: string; amount: number }[]; by_payee: { label: string; amount: number }[];
  trend: Record<string, string | number>[]; trend_series: string[];
  funded_by_others: { total: number; people: { name: string; amount: number }[] };
  biggest: { id: number; date: string; description: string; category: string | null; amount: number; how: string }[];
};
type Plan = {
  month: string; income: number; expected_salary: number | null; spent: number; invested: number; emis: number; repaid_people: number;
  commitments_total: number; commitments_paid: number; still_due: number; pay: Pay; own_share?: number; left: number; left_if_salary: number | null;
  groups: { group: string; total: number; paid: number; due: number; count: number }[];
  items: { source: string; group: string; description: string; due_date: string; amount: number; paid: boolean; overdue: boolean }[];
};

export default function ExpensesPage() {
  const [month] = useGlobalMonth();
  const [tab, setTab] = useTab(["month", "every", "budget"] as const);
  const name = fmtMonth(month, true);
  const state = monthState(month);
  const prevName = fmtMonth(shiftMonth(month, -1), true);
  const { data, loading, error } = useApi<Exp>(`/api/money/expenses?month=${month}`);
  const plan = useApi<Plan>(`/api/money/plan?month=${month}`).data;
  const ed = useResourceEditor("transactions", (r) => String(r.description));
  const open = async (id: number, del = false) => {
    const row = await api<Row>(`/api/transactions/${id}`);
    if (del) ed.remove(row);
    else ed.edit(row);
  };
  const cats = data?.categories ?? [];
  const catIndex = new Map(cats.map((c, i) => [c.category, i]));
  const colorOf = (c: string) => (c === "Uncategorised" || c === "Other" ? OTHER : SERIES[(catIndex.get(c) ?? 0) % SERIES.length]);
  const top = cats[0];
  const up = data?.change_pct != null && data.change_pct > 0;

  return (
    <>
      <PageHeader
        title="Spending"
        description="What you spent, on what, and how it compares with the month before."
        actions={
          <button className="btn primary sm" onClick={openQuickAdd}><Plus size={14} /> Add expense</button>
        }
      />
      <Tabs tabs={[{ value: "month", label: "By category" }, { value: "every", label: "Every expense" }, { value: "budget", label: `Budget for ${fmtMonth(shiftMonth(month, 1), true)}` }]} value={tab} onChange={setTab} />
      {tab === "every" && (
        <div className="section">
          <ExpenseAudit month={month} onEdit={(id) => open(id)} onDelete={(id) => open(id, true)} />
        </div>
      )}
      {tab === "budget" ? <NextMonthBudget month={month} /> : tab === "every" ? null : <>
      {error && <Alert tone="error">{error}</Alert>}
      {loading && !data ? (
        <LoadingState height={320} />
      ) : data ? (
        <>
          <Insight
            icon={Receipt}
            eyebrow={fmtMonth(month, true)}
            tone={up ? "warn" : "teal"}
            headline={
              data.count === 0 ? (
                <>No spends recorded for {fmtMonth(month, true)} yet. Add them with Quick add, or import a card statement on Month-end Close.</>
              ) : (
                <>
                  You spent <b>{inr(data.total)}</b> across {data.count} spends
                  {data.change_pct != null ? <>, <b className={up ? "neg" : "pos"}>{pct(Math.abs(data.change_pct), 0)} {up ? "more" : "less"}</b> than {data.partial_month ? `the same days of ${prevName}` : fmtMonth(data.previous_month, true)}</> : null}
                  {top ? <>. Most went on <b>{top.category}</b> ({inr(top.amount)})</> : null}
.
                </>
              )
            }
            facts={[
              data.funded_by_others.total > 0 && { label: "Paid with others' money", value: inr(data.funded_by_others.total), tone: "warn" },
            ]}
          />

          <div className="grid g-4 section">
            <StatTile breakdown={listBd(`Spent in ${name}, by category`, cats.map((c) => ({ label: c.category, amount: c.amount, note: c.previous ? `${prevName}: ${inr(c.previous)}` : undefined })), data.total, data.partial_month ? `Same days last month (${data.compare_label}): ${inr(data.previous_same_period ?? 0)}` : undefined)} icon={Wallet} tone="ochre" label="Spent" value={inr(data.total)} sub={data.partial_month && data.previous_same_period != null ? `${inr(data.previous_same_period)} in ${data.compare_label} · ${inr(data.previous_total)} in all of ${prevName}` : data.previous_total ? `${inr(data.previous_total)} in ${prevName}` : `No spends in ${prevName}`} badge={data.change_pct != null ? <StatusBadge label={`${up ? "▲" : "▼"} ${pct(Math.abs(data.change_pct), 0)}`} tone={up ? "negative" : "positive"} /> : undefined} />
            <StatTile breakdown={calcBd("Average a day", [{ label: "Spent so far", value: data.total, op: "" }, { label: `Days gone (of ${data.days_in_month})`, value: data.days_gone, op: "÷", plain: true }], { label: "A day", value: data.per_day }, { formula: "Spent so far ÷ days gone", noBars: true, foot: data.projected ? `At this pace the month ends near ${inr(data.projected)}.` : undefined })} icon={CalendarRange} tone="slate" label="Average a day" value={inr(data.per_day)} sub={`${data.days_gone} of ${data.days_in_month} days`} meter={{ value: (100 * data.days_gone) / data.days_in_month, label: "Month gone", tone: "slate" }} />
            <StatTile breakdown={calcBd("Share of income", [{ label: "Spent", value: data.total, op: "" }, { label: `Income in ${name}`, value: data.income, op: "÷" }], { label: "Share", value: data.pct_of_income, pct: true }, { formula: "Spent ÷ income × 100", noBars: true, foot: "The 50/30/20 guide keeps needs + wants under 80% of take-home." })} icon={Gauge} tone={data.pct_of_income != null && data.pct_of_income > 70 ? "neg" : "teal"} label="Share of income" value={pct(data.pct_of_income, 0)} sub={data.income ? `of ${inr(data.income)} in` : "No income recorded"} meter={data.pct_of_income != null ? { value: Math.min(100, data.pct_of_income), label: "Share of income", markers: [50] } : undefined} />
            <StatTile breakdown={leftBd(plan, `Left in ${name}`)} icon={plan && plan.left < 0 ? TrendingDown : TrendingUp} tone={plan && plan.left < 0 ? "neg" : "olive"} label={state === "past" ? "Left over" : "Should be left"} value={plan && state === "past" && !data.count && !data.income ? "—" : inr(plan?.left)} sub={plan ? (toPay(plan.pay) >= 1 ? `after ${inr(toPay(plan.pay))} ${state === "past" ? "not marked paid" : "still to pay"}` : "All commitments paid") : "…"} />
          </div>

          {data.count > 0 && (
            <>
              <div className="grid g-2 section">
                <ChartCard title="By category" subtitle={`Share of ${name} spending`}>
                  <DonutChart data={cats.map((c) => ({ key: c.category, label: c.category, value: c.amount }))} colorFor={colorOf} centerLabel="Spent" />
                </ChartCard>
                <ChartCard title="Spending through the month" subtitle={`Running total, against ${fmtMonth(data.previous_month, true)}`}>
                  <div className="chart-box" style={{ height: 240 }}>
                    <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                      <AreaChart data={data.cumulative} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
                        <CartesianGrid stroke={GRID} vertical={false} />
                        <XAxis dataKey="day" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={16} />
                        <YAxis tickFormatter={inrCompact} tick={AXIS} tickLine={false} axisLine={false} width={60} />
                        <Tooltip content={<ChartTooltip labelFormatter={(d) => `Day ${d}`} />} />
                        <Area type="monotone" dataKey="this_month" name={name} stroke={SERIES[1]} fill={SERIES[1]} fillOpacity={0.16} strokeWidth={2.2} connectNulls={false} />
                        <Line type="monotone" dataKey="last_month" name={prevName} stroke={INK} strokeDasharray="5 4" dot={false} strokeWidth={1.6} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                  <Legend items={[{ label: name, color: SERIES[1] }, { label: prevName, color: INK, dashed: true }]} />
                </ChartCard>
              </div>

              <div className="grid g-2 section">
                <ChartCard title={`What changed from ${prevName}`} subtitle="Right: you spent more. Left: you spent less.">
                  <DivergingBars lessIsGood posLabel="Spent more" negLabel="Spent less" zeroLabel="Same" rows={cats.filter((c) => c.change !== 0).slice(0, 10).map((c) => ({ key: c.category, label: c.category, value: c.change }))} />
                </ChartCard>
                <ChartCard title="Biggest spends" subtitle="Edit one and every page updates" action={<button className="btn sm" onClick={() => setTab("every")}>See all {data.count}</button>}>
                  <div className="table-wrap">
                    <table className="table">
                      <tbody>
                        {data.biggest.slice(0, 5).map((b) => (
                          <tr key={b.id}>
                            <td><div className="cell-main">{b.description}</div><div className="cell-sub">{fmtDate(b.date, true)} · {b.category ?? "No category"} · {b.how}</div></td>
                            <td className="num"><b>{inr(b.amount)}</b></td>
                            <td><RowActions onEdit={() => open(b.id)} onDelete={() => open(b.id, true)} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </ChartCard>
              </div>

              <More title="How you paid, and who you paid" hint="UPI, cards and cash; top shops and apps">
                <div className="grid g-2">
                <ChartCard title="How you paid" subtitle="UPI, cards, cash, and spends paid with someone else's money">
                  <SegmentBar parts={data.by_method.map((m, i) => ({ label: m.label, value: m.amount, color: m.label.startsWith("Paid by") ? SERIES[4] : m.label === "Not set" ? OTHER : SERIES[(i + 2) % SERIES.length] }))} />
                  {data.funded_by_others.people.length > 0 && (
                    <p className="small" style={{ marginBottom: 0 }}>
                      <HandCoins size={13} style={{ verticalAlign: -2 }} /> Paid with others&apos; money: {data.funded_by_others.people.map((p) => `${p.name} ${inr(p.amount)}`).join(", ")}. It&apos;s added to what you owe them on <Link href="/people">People</Link>.
                    </p>
                  )}
                </ChartCard>
                <ChartCard title="Who you paid" subtitle="Top shops, apps and people paid">
                  <RankBars rows={data.by_payee.map((p, i) => ({ key: i, label: p.label, value: p.amount, color: SERIES[1] }))} />
                </ChartCard>
                </div>
              </More>
              <More title="Six-month trend" hint={`Your five biggest categories, up to ${name}`}>
                <ChartCard title="Six-month trend" subtitle="Your five biggest categories this month, and everything else">
                  <StackedBarChart rows={data.trend} series={data.trend_series} colorFor={(s) => colorOf(s)} height={280} />
                </ChartCard>
              </More>
              {plan && <More title="How what's left is worked out" hint="Money in, card bills due, and what leaves the bank"><MonthBalance plan={plan} name={name} past={state === "past"} /></More>}
            </>
          )}
          {data.count === 0 && (
            <div className="card section">
              <EmptyState icon={Receipt} title="No spends yet" description="Tap Add expense. For something a family member paid for, choose “Someone's money” so it's added to what you owe them." action={<button className="btn primary sm" onClick={openQuickAdd}>Add expense</button>} />
            </div>
          )}
        </>
      ) : null}
      </>}
      {ed.element}
    </>
  );
}

/** Income − spends − every commitment this month (paid or still due). Nothing to enter each month. */
function MonthBalance({ plan, name, past }: { plan: Plan; name: string; past: boolean }) {
  const due = plan.items.filter((i) => !i.paid);
  return (
    <section className="card card-pad section">
      <div className="flex between wrap" style={{ gap: 16, alignItems: "flex-start" }}>
        <div style={{ minWidth: 240 }}>
          <div className="eyebrow">{name}</div>
          <div className={`serif big-num ${plan.left < 0 ? "neg" : ""}`}>{inr(plan.left)}</div>
          <div className="muted small" style={{ maxWidth: 360 }}>
            Your SIPs, RDs, EMIs, premiums and fixed bills are taken from what you already set up, every month, automatically. Marking one paid (or adding the same amount yourself) counts it once.
          </div>
          {plan.left_if_salary != null && (
            <div className="small" style={{ marginTop: 6 }}>Salary not added yet. With your usual {inr(plan.expected_salary)}: <b>{inr(plan.left_if_salary)}</b> left.</div>
          )}
        </div>
        <div className="safe-math">
          <div className="flex between"><span>Money in</span><b className="num pos">{inr(plan.income)}</b></div>
          <div className="flex between"><span>Card bills due this month</span><b className="num">− {inr(plan.pay.cards_total)}</b></div>
          <div className="flex between"><span>Paid by UPI, bank or cash</span><b className="num">− {inr(plan.pay.bank_spent)}</b></div>
          <div className="flex between"><span>SIPs and investments paid</span><b className="num">− {inr(plan.pay.invested)}</b></div>
          <div className="flex between"><span>Loan EMIs paid</span><b className="num">− {inr(plan.pay.emis)}</b></div>
          {plan.repaid_people > 0 && <div className="flex between"><span>Paid back to people</span><b className="num">− {inr(plan.repaid_people)}</b></div>}
          <div className="flex between"><span>{past ? "Not marked as paid" : "Still to pay from the bank"}</span><b className="num neg">− {inr(plan.pay.still_due)}</b></div>
          {!!plan.own_share && <div className="flex between"><span>Your share of chits</span><b className="num neg">− {inr(plan.own_share)}</b></div>}
          {plan.pay.cover > 0 && <div className="flex between"><span>People pay you back</span><b className="num pos">{inr(plan.pay.cover)}</b></div>}
          <div className="flex between total"><span>{past ? "Left over" : "Should be left"}</span><Explain breakdown={leftBd(plan, `Left in ${name}`)}><b className="num">{inr(plan.left)}</b></Explain></div>
        </div>
      </div>
      {plan.groups.length > 0 && (
        <div className="commit-groups">
          {plan.groups.map((g) => (
            <div key={g.group} className="commit-group">
              <div className="flex between"><span className="cell-main">{g.group}</span>
                <Explain breakdown={listBd(g.group, plan.items.filter((x) => x.group === g.group).map((x) => ({ label: x.description, amount: x.amount, note: `${fmtDate(x.due_date, true)} · ${x.paid ? "paid" : x.overdue ? "overdue" : "due"}` })), g.total, `${inr(g.paid)} paid · ${inr(g.due)} still due`)}>
                  <b className="num">{inr(g.total)}</b>
                </Explain>
              </div>
              <div className="cell-sub">{g.paid ? `${inr(g.paid)} paid` : ""}{g.paid && g.due ? " · " : ""}{g.due ? <span className="warn">{inr(g.due)} due</span> : ""}</div>
            </div>
          ))}
        </div>
      )}
      {due.length > 0 && (
        <div className="due-chips">
          {due.slice(0, 10).map((d, i) => (
            <span key={i} className={`chip static ${d.overdue ? "neg" : ""}`}>{d.description} · {inr(d.amount)} · {fmtDate(d.due_date, true)}</span>
          ))}
          <Link className="small" href="/obligations">Mark paid on Upcoming Obligations</Link>
        </div>
      )}
    </section>
  );
}
