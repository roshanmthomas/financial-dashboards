"use client";
import { cashLeftBd, listBd, savedBd } from "@/lib/breakdowns";
import { useGlobalMonth } from "@/lib/month";
import { ArrowDownCircle, ArrowUpCircle, Landmark, PiggyBank, Plus, Receipt, SlidersHorizontal, TrendingUp } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CashFlowChart, HBarChart, SavingsRateChart, StackedBarChart, WaterfallChart } from "@/components/charts";
import { DataTable, type Column } from "@/components/DataTable";
import { signedAmount, TxnCard, TYPE_LABEL, useNameMap } from "@/components/domain";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { Insight } from "@/components/Insight";
import { RankBars, SegmentBar, StatTile } from "@/components/visuals";
import { SERIES } from "@/components/charts";
import {
  ChartCard,
  CurrencyDisplay,
  DateRangePicker,
  EmptyState,
  FilterBar,
  PageHeader,
  SearchInput,
  StatusBadge,
  Tabs,
  type DateRange,
} from "@/components/ui";
import { useApi } from "@/lib/api";
import { useIsPhone } from "@/lib/useMedia";
import { fmtDate, fmtMonth, inr, monthKey, pct, shiftMonth } from "@/lib/format";
import { TXN_TYPES } from "@/lib/resources";
import type { CashflowMonth, MonthSummary, Row } from "@/lib/types";

type Tab = "list" | "cashflow";

export default function TransactionsPage() {
  const [tab, setTab] = useState<Tab>("list");
  const ed = useResourceEditor("transactions", (t) => `${t.description} (${inr(Number(t.amount))})`);
  return (
    <>
      <PageHeader
        title="Transactions & Cash Flow"
        description="Every rupee in and out. Transfers between your own accounts never count as income or spending."
        actions={
          <button className="btn primary" onClick={() => ed.create()}>
            <Plus size={15} /> Add transaction
          </button>
        }
      />
      <Tabs
        tabs={[
          { value: "list", label: "Transactions" },
          { value: "cashflow", label: "Cash flow analysis" },
        ]}
        value={tab}
        onChange={setTab}
      />
      <CashStory />
      {tab === "list" ? <TransactionList ed={ed} /> : <CashFlow />}
      {ed.element}
    </>
  );
}

/** One-line story for the current month: spend vs last month, biggest category, savings rate. */
function CashStory() {
  const cf = useApi<CashflowMonth[]>("/api/analytics/cashflow?months=12");
  const ms = useApi<MonthSummary>(`/api/analytics/month-summary?month=${monthKey()}`);
  const ex = useApi<{ partial_month?: boolean; previous_same_period?: number; compare_label?: string }>(`/api/money/expenses?month=${monthKey()}`);
  const now = (cf.data ?? []).find((r) => r.month === monthKey());
  const prev = (cf.data ?? []).find((r) => r.month === shiftMonth(monthKey(), -1));
  const top = [...(ms.data?.categories ?? [])].sort((a, b) => b.amount - a.amount)[0];
  const months = (cf.data ?? []).filter((r) => r.txn_count > 0 && r.month < monthKey());
  const avgSpend = months.length ? months.reduce((s, r) => s + r.expenses, 0) / months.length : null;
  if (!now || !now.txn_count)
    return <Insight loading={cf.loading && !cf.data} headline={cf.data ? <>Nothing recorded for {fmtMonth(monthKey(), true)} yet. Add this month&apos;s salary and spends to see where your money goes.</> : null} tone="ink" />;
  // v29.16: compare with the same days of last month, not all of it
  const same = ex.data?.partial_month ? ex.data.previous_same_period ?? null : prev?.expenses ?? null;
  const diff = same != null && same > 0 ? now.expenses - same : null;
  return (
    <Insight
      icon={Receipt}
      tone={now.savings < 0 ? "neg" : "teal"}
      eyebrow={`${fmtMonth(monthKey(), true)} so far`}
      headline={
        <>
          You have spent <b>{inr(now.expenses)}</b> this month
          {diff != null ? (
            <>
              , <b className={diff <= 0 ? "pos" : "neg"}>{inr(Math.abs(diff))} {diff <= 0 ? "less" : "more"}</b> than{" "}
              {ex.data?.partial_month ? `the same days last month (${ex.data.compare_label})` : `all of ${fmtMonth(prev!.month, true).split(" ")[0]}`}
            </>
          ) : null}
          {top && now.expenses > 0 ? (
            top.amount / now.expenses >= 0.995 ? (
              <>
                . So far it is all <b>{top.category}</b>.
              </>
            ) : (
              <>
                . <b>{top.category}</b> is the biggest item at {pct((top.amount / now.expenses) * 100, 0)} of spending.
              </>
            )
          ) : (
            "."
          )}
        </>
      }
      facts={[
        now.income > 0 && { label: "Income", value: inr(now.income), tone: "pos" },
        { label: "Saved so far", value: inr(now.savings), tone: now.savings >= 0 ? "pos" : "neg" },
        now.savings_rate != null && { label: "Savings rate", value: pct(now.savings_rate, 0) },
        avgSpend != null && { label: `Avg monthly spend (${months.length} mo)`, value: inr(avgSpend) },
      ]}
    />
  );
}

function TransactionList({ ed }: { ed: ReturnType<typeof useResourceEditor> }) {
  const { data, loading } = useApi<Row[]>("/api/transactions");
  const accounts = useNameMap("/api/accounts");
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [category, setCategory] = useState("");
  const [account, setAccount] = useState("");
  // v29.16: tiles and list start on this month, like the story above them ("All" shows everything)
  const [range, setRange] = useState<DateRange>(() => {
    const n = new Date();
    const ym = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}`;
    const last = new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate();
    return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, "0")}` };
  });
  const phone = useIsPhone();
  const [showFilters, setShowFilters] = useState(false);
  const activeFilters = [type, category, account, range.from, range.to].filter(Boolean).length;

  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("q");
    if (p) setQ(p);
  }, []);

  const categories = useMemo(() => Array.from(new Set((data ?? []).map((t) => String(t.category ?? "")).filter(Boolean))).sort(), [data]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data ?? []).filter((t) => {
      if (type && t.txn_type !== type) return false;
      if (category && t.category !== category) return false;
      if (account && String(t.account_id) !== account && String(t.to_account_id) !== account) return false;
      const d = String(t.txn_date);
      if (range.from && d < range.from) return false;
      if (range.to && d > range.to) return false;
      if (needle && !`${t.description} ${t.payee ?? ""} ${t.category ?? ""} ${t.reference ?? ""} ${t.notes ?? ""} ${t.amount}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [data, q, type, category, account, range]);

  const totals = useMemo(() => {
    // v29.20: same rules as the monthly expense on every page: money spent for
    // someone else is lent (People), not your spending.
    const live = rows.filter((t) => t.status !== "reversed" && !t.deducted_at_source && t.scope !== "for_person");
    const lent = rows.filter((t) => t.status !== "reversed" && t.scope === "for_person").reduce((s, t) => s + Number(t.amount), 0);
    const sum = (k: string) => live.filter((t) => t.txn_type === k).reduce((s, t) => s + Number(t.amount), 0);
    const cats = new Map<string, number>();
    live.filter((t) => t.txn_type === "expense").forEach((t) => cats.set(String(t.category || "Uncategorised"), (cats.get(String(t.category || "Uncategorised")) ?? 0) + Number(t.amount)));
    const topCats = Array.from(cats.entries()).sort((a, b) => b[1] - a[1]);
    const count = (k: string) => live.filter((t) => t.txn_type === k).length;
    const biggest = live.filter((t) => t.txn_type === "expense").sort((a, b) => Number(b.amount) - Number(a.amount)).slice(0, 4);
    // v29.18: per-category lines for the hover breakdowns
    const byCat = (k: string) => {
      const mm = new Map<string, number>();
      live.filter((t) => t.txn_type === k).forEach((t) => mm.set(String(t.category || "Uncategorised"), (mm.get(String(t.category || "Uncategorised")) ?? 0) + Number(t.amount)));
      return Array.from(mm.entries()).sort((a, b) => b[1] - a[1]).map(([label, amount]) => ({ label, amount }));
    };
    return { income: sum("income"), expense: sum("expense"), investment: sum("investment"), loan: sum("loan_payment"), topCats, count, biggest, byCat, lent };
  }, [rows]);

  const cols: Column<Row>[] = [
    { key: "txn_date", header: "Date", render: (t) => <span className="nowrap">{fmtDate(String(t.txn_date))}</span> },
    {
      key: "description",
      header: "Description",
      render: (t) => (
        <div>
          <div className="cell-main">{String(t.description)}</div>
          {!!(t.deducted_at_source || t.reference) && (
            <div className="cell-sub">
              {[t.deducted_at_source ? "Deducted at source" : null, t.reference ? `Ref ${t.reference}` : null]
                .filter(Boolean)
                .join(" · ")}
            </div>
          )}
        </div>
      ),
    },
    { key: "category", header: "Category", render: (t) => (t.category ? String(t.category) : <span className="muted">Uncategorised</span>) },
    {
      key: "account_id",
      header: "Account",
      render: (t) =>
        t.txn_type === "transfer" ? (
          <span className="nowrap">
            {accounts.get(Number(t.account_id)) ?? "—"} → {accounts.get(Number(t.to_account_id)) ?? "Card"}
          </span>
        ) : (
          accounts.get(Number(t.account_id)) ?? "—"
        ),
      sortValue: (t) => accounts.get(Number(t.account_id)) ?? "",
    },
    { key: "txn_type", header: "Type", render: (t) => TYPE_LABEL[String(t.txn_type)] },
    { key: "amount", header: "Amount", align: "right", render: signedAmount, sortValue: (t) => Number(t.amount) },
    { key: "status", header: "Status", render: (t) => <StatusBadge status={String(t.status)} /> },
    { key: "actions", header: "", align: "right", render: (t) => <RowActions onEdit={() => ed.edit(t)} onDelete={() => ed.remove(t)} /> },
  ];

  return (
    <>
      <div className="grid g-4">
        <StatTile breakdown={listBd("Money in, by category", totals.byCat("income"), totals.income, "For the rows shown by the filters. Transfers are left out.")} icon={ArrowDownCircle} tone="teal" label="Money in" value={<span className="pos">{inr(totals.income)}</span>} sub={`${totals.count("income")} income entries`} />
        <StatTile breakdown={listBd("Spent, by category", totals.byCat("expense"), totals.expense, <>For the rows shown by the filters: bank, UPI, cash and card spends on the day spent. For a whole month it matches Overview and Expenses.{totals.lent > 0 ? ` ${inr(totals.lent)} spent for other people is lent, not counted.` : ""}</>)} icon={ArrowUpCircle} tone="ochre" label="Spent" value={inr(totals.expense)} sub={totals.income > 0 ? `${pct((totals.expense / totals.income) * 100, 0)} of money in` : `${totals.count("expense")} expenses`} />
        <StatTile breakdown={listBd("Invested, by category", totals.byCat("investment"), totals.investment, "EPF deducted at source is left out (already outside your take-home).")} icon={TrendingUp} tone="olive" label="Invested" value={inr(totals.investment)} sub={totals.income > 0 ? `${pct((totals.investment / totals.income) * 100, 0)} of money in` : `${totals.count("investment")} entries`} />
        <StatTile breakdown={listBd("Loan payments", totals.byCat("loan_payment"), totals.loan)} icon={Landmark} tone="slate" label="Loan payments" value={inr(totals.loan)} sub={`${totals.count("loan_payment")} EMIs and repayments`} />
      </div>
      <p className="muted small" style={{ margin: "8px 2px 0" }}>Totals follow the filters below. Transfers between your own accounts are left out.</p>
      {(totals.income > 0 || totals.topCats.length > 0) && (
        <div className="grid g-main section">
          <ChartCard title="Where the money went" subtitle="Top spending categories for the rows shown">
            {totals.topCats.length ? (
              <RankBars rows={totals.topCats.slice(0, 6).map(([c, v], i) => ({ key: c, label: c, sub: totals.expense > 0 ? `${pct((v / totals.expense) * 100, 0)} of spending` : undefined, value: v, color: SERIES[i % SERIES.length] }))} />
            ) : (
              <EmptyState title="No spending in this view" compact />
            )}
          </ChartCard>
          <ChartCard title="Every rupee in" subtitle="How money in was used, for the rows shown">
            {totals.income > 0 ? (
              <SegmentBar
                height={16}
                parts={[
                  { label: "Spent", value: totals.expense, color: SERIES[1] },
                  { label: "Invested", value: totals.investment, color: SERIES[3] },
                  { label: "Loans", value: totals.loan, color: SERIES[2] },
                  { label: "Left over", value: Math.max(0, totals.income - totals.expense - totals.investment - totals.loan), color: SERIES[0] },
                ]}
              />
            ) : (
              <EmptyState title="No income in this view" description="Widen the date range to include a salary." compact />
            )}
            {totals.income > 0 && totals.income - totals.expense - totals.investment - totals.loan < 0 && (
              <p className="small neg" style={{ margin: "10px 0 0" }}>Outgoings are {inr(totals.expense + totals.investment + totals.loan - totals.income)} more than money in for these rows.</p>
            )}
            {totals.biggest.length > 0 && (
              <div className="mt-2">
                <div className="small muted" style={{ marginBottom: 6 }}>Biggest single spends</div>
                <div className="stat-list">
                  {totals.biggest.map((t) => (
                    <div key={t.id} className="flex" style={{ justifyContent: "space-between", gap: 10, padding: "7px 0", borderBottom: "1px solid var(--border)" }}>
                      <span style={{ minWidth: 0 }}>
                        <span className="cell-main">{String(t.description)}</span>
                        <span className="cell-sub" style={{ display: "block" }}>{fmtDate(String(t.txn_date), true)} · {String(t.category ?? "Uncategorised")}</span>
                      </span>
                      <strong className="num">{inr(Number(t.amount))}</strong>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </ChartCard>
        </div>
      )}
      <section className="card section">
        <FilterBar>
          <SearchInput value={q} onChange={setQ} placeholder="Search description, reference…" />
          {phone && (
            <button className="btn sm" onClick={() => setShowFilters((v) => !v)} aria-expanded={showFilters}>
              <SlidersHorizontal size={14} /> Filters{activeFilters ? ` (${activeFilters})` : ""}
            </button>
          )}
          {(!phone || showFilters) && (
          <>
          <select className="select" value={type} onChange={(e) => setType(e.target.value)} aria-label="Type">
            <option value="">All types</option>
            {TXN_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          <select className="select" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <select className="select" value={account} onChange={(e) => setAccount(e.target.value)} aria-label="Account">
            <option value="">All accounts</option>
            {Array.from(accounts.entries()).map(([id, n]) => (
              <option key={id} value={id}>
                {n}
              </option>
            ))}
          </select>
          <DateRangePicker value={range} onChange={setRange} />
          </>
          )}
        </FilterBar>
        <DataTable
          columns={cols}
          rows={rows}
          loading={loading}
          initialSort={{ key: "txn_date", dir: "desc" }}
          card={(t) => (
            <TxnCard
              t={t}
              account={t.account_id ? accounts.get(Number(t.account_id)) : undefined}
              actions={<RowActions onEdit={() => ed.edit(t)} onDelete={() => ed.remove(t)} />}
            />
          )}
          empty={
            <EmptyState
              icon={Receipt}
              title={data?.length ? "No transactions match these filters" : "No transactions yet"}
              description={data?.length ? "Clear a filter to see more." : "Add your first transaction to start tracking cash flow."}
              action={!data?.length ? <button className="btn sm primary" onClick={() => ed.create()}>Add transaction</button> : undefined}
            />
          }
        />
      </section>
    </>
  );
}

function CashFlow() {
  const cf = useApi<CashflowMonth[]>("/api/analytics/cashflow?months=12");
  const [month, setMonth] = useGlobalMonth();
  const ms = useApi<MonthSummary>(`/api/analytics/month-summary?month=${month}`);
  const contrib = useApi<{ series: string[]; rows: Record<string, string | number>[] }>("/api/analytics/investment-contributions?months=12");
  const m = ms.data;
  const active = (cf.data ?? []).filter((r) => r.txn_count > 0);
  return (
    <>
      <div className="flex between wrap" style={{ marginBottom: 14 }}>
        <div className="flex">
          <button className="btn sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
          <strong key={month} className="serif month-flip" style={{ fontSize: 17, minWidth: 140, textAlign: "center" }}>{fmtMonth(month, true)}</strong>
          <button className="btn sm" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">›</button>
        </div>
        <span className="muted small">Saved = invested + loan principal repaid + what stayed in the bank (money that left with no record is not counted)</span>
      </div>
      <div className="grid g-5">
        <StatTile breakdown={m ? listBd("Income", [{ label: "Recorded income", amount: m.income }], m.income) : null} icon={ArrowDownCircle} tone="teal" label="Income" value={<span className="pos">{inr(m?.income)}</span>} />
        <StatTile breakdown={m ? listBd("Expenses, by category", m.categories.map((c) => ({ label: c.category, amount: c.amount })), m.expenses) : null} icon={ArrowUpCircle} tone="ochre" label="Expenses" value={inr(m?.expenses)} />
        <StatTile breakdown={m ? listBd("Investments, by category", m.investment_categories.map((c) => ({ label: c.category, amount: c.amount })), m.investment) : null} icon={TrendingUp} tone="olive" label="Investments" value={inr(m?.investment)} />
        <StatTile breakdown={cashLeftBd(m)} icon={Landmark} tone="slate" label="Loan payments" value={inr(m?.loan_payment)} />
        <StatTile breakdown={savedBd(m)}
          icon={PiggyBank}
          tone={(m?.savings ?? 0) < 0 ? "neg" : "teal"}
          label="Saved"
          value={<CurrencyDisplay value={m?.savings} colored />}
          sub={m?.unexplained_out ? `Not counting ${inr(m.unexplained_out)} that left with no record` : "Invested + principal + kept in the bank"}
          ring={m?.savings_rate != null ? { value: Math.max(0, m.savings_rate), label: "Savings rate" } : undefined}
        />
      </div>
      <div className="grid g-2 section">
        <ChartCard title="Monthly Cash Flow" subtitle={`Where ${fmtMonth(month, true)} income went`}>
          <WaterfallChart month={m} loading={ms.loading} />
        </ChartCard>
        <ChartCard title="Expense Categories" subtitle={`Spending by category, ${fmtMonth(month, true)}`}>
          <HBarChart data={(m?.categories ?? []).map((c) => ({ label: c.category, value: c.amount }))} loading={ms.loading} emptyTitle="No expenses this month" />
        </ChartCard>
      </div>
      <div className="grid g-main section">
        <ChartCard title="Income vs Expenses" subtitle="Last 12 months">
          <CashFlowChart months={cf.data} loading={cf.loading} />
        </ChartCard>
        <ChartCard title="Monthly Savings Rate" subtitle="Savings as a share of income">
          <SavingsRateChart months={cf.data} loading={cf.loading} />
        </ChartCard>
      </div>
      <div className="section">
        <ChartCard title="Investment Contribution Trend" subtitle="Monthly investment contributions by category (excludes amounts deducted at source)">
          <StackedBarChart rows={contrib.data?.rows ?? []} series={contrib.data?.series ?? []} loading={contrib.loading} emptyTitle="No investment contributions recorded" />
        </ChartCard>
      </div>
      <section className="card section">
        <div className="card-head" style={{ paddingBottom: 12 }}>
          <div>
            <h3>Monthly Summary</h3>
            <p>Months with recorded transactions</p>
          </div>
        </div>
        <DataTable
          rows={active.map((r) => ({ ...r, id: undefined as unknown as number }))}
          rowKey={(r) => r.month}
          initialSort={{ key: "month", dir: "desc" }}
          empty={<EmptyState title="No months with transactions yet" compact />}
          columns={[
            { key: "month", header: "Month", render: (r) => fmtMonth(r.month, true) },
            { key: "income", header: "Income", align: "right", render: (r) => inr(r.income) },
            { key: "expenses", header: "Expenses", align: "right", render: (r) => inr(r.expenses) },
            { key: "investment", header: "Invested", align: "right", render: (r) => inr(r.investment) },
            { key: "loan_payment", header: "Loans", align: "right", render: (r) => inr(r.loan_payment) },
            { key: "savings", header: "Saved", align: "right", render: (r) => <CurrencyDisplay value={r.savings} colored /> },
            { key: "savings_rate", header: "Rate", align: "right", render: (r) => pct(r.savings_rate) },
          ]}
        />
      </section>
    </>
  );
}
