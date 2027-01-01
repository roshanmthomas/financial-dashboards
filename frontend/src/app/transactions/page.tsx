"use client";
import { listBd } from "@/lib/breakdowns";
import { useGlobalMonth } from "@/lib/month";
import { ArrowDownCircle, ArrowUpCircle, Landmark, Plus, Receipt, SlidersHorizontal, TrendingUp } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { DataTable, type Column } from "@/components/DataTable";
import { signedAmount, TxnCard, TYPE_LABEL, useNameMap } from "@/components/domain";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { StatTile } from "@/components/visuals";
import { Alert, DateRangePicker, EmptyState, FilterBar, PageHeader, SearchInput, Segmented, StatusBadge, type DateRange } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useIsPhone } from "@/lib/useMedia";
import { fmtDate, fmtMonth, inr, pct } from "@/lib/format";
import { TXN_TYPES } from "@/lib/resources";
import type { Row } from "@/lib/types";

export default function TransactionsPage() {
  const ed = useResourceEditor("transactions", (t) => `${t.description} (${inr(Number(t.amount))})`);
  return (
    <>
      <PageHeader
        title="Transactions"
        description="Every rupee in and out. Transfers between your own accounts never count as income or spending."
        actions={<button className="btn primary" onClick={() => ed.create()}><Plus size={15} /> Add transaction</button>}
      />
      <TransactionList ed={ed} />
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
  const [account, setAccount] = useState("");
  // v29.28: the list follows the month bar. "All months" is the only way out of it, and says so.
  const [month] = useGlobalMonth();
  const [scope, setScope] = useState<"month" | "all">("month");
  const inMonth = useApi<{ month: string; ids: number[]; moved: number[] }>(`/api/money/month-rows?month=${month}`).data;
  const monthIds = useMemo(() => new Set(inMonth?.ids ?? []), [inMonth]);
  const moved = useMemo(() => new Set(inMonth?.moved ?? []), [inMonth]);
  const [range, setRange] = useState<DateRange>({ from: "", to: "" });
  const phone = useIsPhone();
  const [showFilters, setShowFilters] = useState(false);
  const activeFilters = [type, category, account, ...(scope === "all" ? [range.from, range.to] : [])].filter(Boolean).length;

  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("q");
    if (p) {
      setQ(p);
      setScope("all"); // a search from the top bar looks through every month
    }
  }, []);

  const categories = useMemo(() => Array.from(new Set((data ?? []).map((t) => String(t.category ?? "")).filter(Boolean))).sort(), [data]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data ?? []).filter((t) => {
      if (type && t.txn_type !== type) return false;
      if (category && t.category !== category) return false;
      if (account && String(t.account_id) !== account && String(t.to_account_id) !== account) return false;
      if (scope === "month") {
        if (!monthIds.has(Number(t.id))) return false;
      } else {
        const d = String(t.txn_date);
        if (range.from && d < range.from) return false;
        if (range.to && d > range.to) return false;
      }
      if (needle && !`${t.description} ${t.payee ?? ""} ${t.category ?? ""} ${t.reference ?? ""} ${t.notes ?? ""} ${t.amount}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [data, q, type, category, account, range, scope, monthIds]);

  const totals = useMemo(() => {
    // v29.20: same rules as the monthly expense on every page: money spent for
    // someone else is lent (People), not your spending.
    const live = rows.filter((t) => t.status !== "reversed" && !t.deducted_at_source && t.scope !== "for_person");
    const lent = rows.filter((t) => t.status !== "reversed" && t.scope === "for_person").reduce((s, t) => s + Number(t.amount), 0);
    const sum = (k: string) => live.filter((t) => t.txn_type === k).reduce((s, t) => s + Number(t.amount), 0);
    const count = (k: string) => live.filter((t) => t.txn_type === k).length;
    // v29.18: per-category lines for the hover breakdowns
    const byCat = (k: string) => {
      const mm = new Map<string, number>();
      live.filter((t) => t.txn_type === k).forEach((t) => mm.set(String(t.category || "Uncategorised"), (mm.get(String(t.category || "Uncategorised")) ?? 0) + Number(t.amount)));
      return Array.from(mm.entries()).sort((a, b) => b[1] - a[1]).map(([label, amount]) => ({ label, amount }));
    };
    return { income: sum("income"), expense: sum("expense"), investment: sum("investment"), loan: sum("loan_payment"), count, byCat, lent };
  }, [rows]);

  const cols: Column<Row>[] = [
    { key: "txn_date", header: "Date", render: (t) => <span className="nowrap">{fmtDate(String(t.txn_date))}</span> },
    {
      key: "description",
      header: "Description",
      render: (t) => (
        <div>
          <div className="cell-main">{String(t.description)}</div>
          {!!(t.deducted_at_source || t.reference || (scope === "month" && moved.has(Number(t.id)))) && (
            <div className="cell-sub">
              {[scope === "month" && moved.has(Number(t.id)) ? `Counts in ${fmtMonth(month, true)}` : null, t.deducted_at_source ? "Deducted at source" : null, t.reference ? `Ref ${t.reference}` : null]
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
      {scope === "all" && (
        <Alert tone="info">Showing <b>all months</b>, not only {fmtMonth(month, true)}. <button className="link-btn" onClick={() => setScope("month")}>Back to {fmtMonth(month, true)}</button></Alert>
      )}
      <div className="grid g-4">
        <StatTile breakdown={listBd("Money in, by category", totals.byCat("income"), totals.income, "For the rows shown by the filters. Transfers are left out.")} icon={ArrowDownCircle} tone="teal" label="Money in" value={<span className="pos">{inr(totals.income)}</span>} sub={`${totals.count("income")} income entries`} />
        <StatTile breakdown={listBd("Spent, by category", totals.byCat("expense"), totals.expense, <>For the rows shown by the filters: bank, UPI, cash and card spends on the day spent. For a whole month it matches Overview and Expenses.{totals.lent > 0 ? ` ${inr(totals.lent)} spent for other people is lent, not counted.` : ""}</>)} icon={ArrowUpCircle} tone="ochre" label="Spent" value={inr(totals.expense)} sub={totals.income > 0 ? `${pct((totals.expense / totals.income) * 100, 0)} of money in` : `${totals.count("expense")} expenses`} />
        <StatTile breakdown={listBd("Invested, by category", totals.byCat("investment"), totals.investment, "EPF deducted at source is left out (already outside your take-home).")} icon={TrendingUp} tone="olive" label="Invested" value={inr(totals.investment)} sub={totals.income > 0 ? `${pct((totals.investment / totals.income) * 100, 0)} of money in` : `${totals.count("investment")} entries`} />
        <StatTile breakdown={listBd("Loan payments", totals.byCat("loan_payment"), totals.loan)} icon={Landmark} tone="slate" label="Loan payments" value={inr(totals.loan)} sub={`${totals.count("loan_payment")} EMIs and repayments`} />
      </div>
      <section className="card section">
        <FilterBar>
          <Segmented options={[{ value: "month", label: fmtMonth(month, true) }, { value: "all", label: "All months" }]} value={scope} onChange={(v) => setScope(v as "month" | "all")} />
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
          {scope === "all" && <DateRangePicker value={range} onChange={setRange} />}
          </>
          )}
        </FilterBar>
        <DataTable
          columns={cols}
          rows={rows}
          loading={loading || (scope === "month" && !inMonth)}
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
              title={data?.length ? (scope === "month" && !q && !type && !category && !account ? `Nothing recorded in ${fmtMonth(month, true)}` : "No transactions match these filters") : "No transactions yet"}
              description={data?.length ? scope === "month" ? "Pick another month above, or look through all months." : "Clear a filter to see more." : "Add your first transaction to start tracking cash flow."}
              action={!data?.length ? <button className="btn sm primary" onClick={() => ed.create()}>Add transaction</button> : undefined}
            />
          }
        />
      </section>
    </>
  );
}
