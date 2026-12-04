"use client";
import { Plus, Receipt, SlidersHorizontal } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { CashFlowChart, HBarChart, SavingsRateChart, StackedBarChart, WaterfallChart } from "@/components/charts";
import { DataTable, type Column } from "@/components/DataTable";
import { signedAmount, TxnCard, TYPE_LABEL, useNameMap } from "@/components/domain";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import {
  ChartCard,
  CurrencyDisplay,
  DateRangePicker,
  EmptyState,
  FilterBar,
  MiniKPI,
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
      {tab === "list" ? <TransactionList ed={ed} /> : <CashFlow />}
      {ed.element}
    </>
  );
}

function TransactionList({ ed }: { ed: ReturnType<typeof useResourceEditor> }) {
  const { data, loading } = useApi<Row[]>("/api/transactions");
  const accounts = useNameMap("/api/accounts");
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [category, setCategory] = useState("");
  const [scope, setScope] = useState("");
  const [account, setAccount] = useState("");
  const [range, setRange] = useState<DateRange>({ from: "", to: "" });
  const phone = useIsPhone();
  const [showFilters, setShowFilters] = useState(false);
  const activeFilters = [type, category, scope, account, range.from, range.to].filter(Boolean).length;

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
      if (scope && t.scope !== scope) return false;
      if (account && String(t.account_id) !== account && String(t.to_account_id) !== account) return false;
      const d = String(t.txn_date);
      if (range.from && d < range.from) return false;
      if (range.to && d > range.to) return false;
      if (needle && !`${t.description} ${t.category ?? ""} ${t.reference ?? ""} ${t.notes ?? ""}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [data, q, type, category, scope, account, range]);

  const totals = useMemo(() => {
    const live = rows.filter((t) => t.status !== "reversed" && !t.deducted_at_source);
    const sum = (k: string) => live.filter((t) => t.txn_type === k).reduce((s, t) => s + Number(t.amount), 0);
    return { income: sum("income"), expense: sum("expense"), investment: sum("investment"), loan: sum("loan_payment") };
  }, [rows]);

  const cols: Column<Row>[] = [
    { key: "txn_date", header: "Date", render: (t) => <span className="nowrap">{fmtDate(String(t.txn_date))}</span> },
    {
      key: "description",
      header: "Description",
      render: (t) => (
        <div>
          <div className="cell-main">{String(t.description)}</div>
          {!!(t.deducted_at_source || t.scope === "shared" || t.reference) && (
            <div className="cell-sub">
              {[t.scope === "shared" && t.txn_type === "expense" ? "Shared" : null, t.deducted_at_source ? "Deducted at source" : null, t.reference ? `Ref ${t.reference}` : null]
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
        <MiniKPI label="Income (filtered)" value={<span className="pos">{inr(totals.income)}</span>} />
        <MiniKPI label="Expenses (filtered)" value={inr(totals.expense)} />
        <MiniKPI label="Investments (filtered)" value={inr(totals.investment)} />
        <MiniKPI label="Loan payments (filtered)" value={inr(totals.loan)} />
      </div>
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
          <select className="select" value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Scope">
            <option value="">Personal &amp; shared</option>
            <option value="personal">Personal</option>
            <option value="shared">Shared</option>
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
  const [month, setMonth] = useState(monthKey());
  const ms = useApi<MonthSummary>(`/api/analytics/month-summary?month=${month}`);
  const contrib = useApi<{ series: string[]; rows: Record<string, string | number>[] }>("/api/analytics/investment-contributions?months=12");
  const m = ms.data;
  const active = (cf.data ?? []).filter((r) => r.txn_count > 0);
  return (
    <>
      <div className="flex between wrap" style={{ marginBottom: 14 }}>
        <div className="flex">
          <button className="btn sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
          <strong className="serif" style={{ fontSize: 17, minWidth: 140, textAlign: "center" }}>{fmtMonth(month, true)}</strong>
          <button className="btn sm" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">›</button>
        </div>
        <span className="muted small">Savings = income − expenses − investment contributions − loan payments</span>
      </div>
      <div className="grid g-5">
        <MiniKPI label="Income" value={<span className="pos">{inr(m?.income)}</span>} />
        <MiniKPI label="Expenses" value={inr(m?.expenses)} sub={m ? `Personal ${inr(m.expense_personal)} · Shared ${inr(m.expense_shared)}` : undefined} />
        <MiniKPI label="Investments" value={inr(m?.investment)} />
        <MiniKPI label="Loan payments" value={inr(m?.loan_payment)} />
        <MiniKPI label="Savings" value={<CurrencyDisplay value={m?.savings} colored />} sub={`Savings rate ${pct(m?.savings_rate)}`} />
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
            { key: "expense_personal", header: "Personal", align: "right", render: (r) => inr(r.expense_personal) },
            { key: "expense_shared", header: "Shared", align: "right", render: (r) => inr(r.expense_shared) },
            { key: "investment", header: "Invested", align: "right", render: (r) => inr(r.investment) },
            { key: "loan_payment", header: "Loans", align: "right", render: (r) => inr(r.loan_payment) },
            { key: "savings", header: "Savings", align: "right", render: (r) => <CurrencyDisplay value={r.savings} colored /> },
            { key: "savings_rate", header: "Rate", align: "right", render: (r) => pct(r.savings_rate) },
          ]}
        />
      </section>
    </>
  );
}
