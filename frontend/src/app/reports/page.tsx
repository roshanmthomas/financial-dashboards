"use client";
import { AlertTriangle, CheckCircle2, Info, Printer, XCircle } from "lucide-react";
import { useState } from "react";
import { HBarChart, SERIES } from "@/components/charts";
import { DataTable } from "@/components/DataTable";
import { ChartCard, CurrencyDisplay, EmptyState, LoadingState, MiniKPI, PageHeader, Segmented, StatLine, Tabs } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr, monthKey, pct, pctSigned, shiftMonth, titleCase } from "@/lib/format";
import type { HistoryPoint, LoanRow, MonthSummary, Portfolio, Position, QualityCheck } from "@/lib/types";

type Tab = "monthly" | "networth" | "investments" | "expenses" | "loans" | "quality";

export default function ReportsPage() {
  const [tab, setTab] = useState<Tab>("monthly");
  return (
    <>
      <PageHeader
        title="Reports & Audit"
        description="Printable reports built from your records, plus data-quality and reconciliation checks."
        actions={<button className="btn" onClick={() => window.print()}><Printer size={15} /> Print / save as PDF</button>}
      />
      <div className="no-print">
        <Tabs
          tabs={[
            { value: "monthly", label: "Monthly report" },
            { value: "networth", label: "Net worth" },
            { value: "investments", label: "Investments" },
            { value: "expenses", label: "Expenses" },
            { value: "loans", label: "Loans" },
            { value: "quality", label: "Data quality" },
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>
      {tab === "monthly" && <MonthlyReport />}
      {tab === "networth" && <NetWorthReport />}
      {tab === "investments" && <InvestmentReport />}
      {tab === "expenses" && <ExpenseReport />}
      {tab === "loans" && <LoanReport />}
      {tab === "quality" && <QualityReport />}
    </>
  );
}

function MonthlyReport() {
  const [month, setMonth] = useState(shiftMonth(monthKey(), -1));
  const { data: m, loading } = useApi<MonthSummary>(`/api/analytics/month-summary?month=${month}`);
  const prev = useApi<MonthSummary>(`/api/analytics/month-summary?month=${shiftMonth(month, -1)}`).data;
  const delta = (a?: number, b?: number) => (a != null && b != null && prev && prev.txn_count > 0 ? a - b : null);
  return (
    <>
      <div className="flex" style={{ marginBottom: 14 }}>
        <button className="btn sm no-print" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
        <strong className="serif" style={{ fontSize: 18, minWidth: 160, textAlign: "center" }}>{fmtMonth(month, true)}</strong>
        <button className="btn sm no-print" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">›</button>
      </div>
      {loading ? <LoadingState /> : !m || m.txn_count === 0 ? (
        <div className="card"><EmptyState title="No transactions in this month" /></div>
      ) : (
        <>
          <div className="grid g-3">
            <ChartCard title="Summary" subtitle={`${m.txn_count} transactions`}>
              <div className="stat-list">
                <StatLine label="Income" value={inr(m.income)} sub={delta(m.income, prev?.income) != null ? `${inrDelta(delta(m.income, prev?.income))} vs prior` : undefined} />
                <StatLine label="Personal expenses" value={`− ${inr(m.expense_personal)}`} />
                <StatLine label="Shared expenses" value={`− ${inr(m.expense_shared)}`} />
                <StatLine label="Investment contributions" value={`− ${inr(m.investment)}`} />
                <StatLine label="Loan payments" value={`− ${inr(m.loan_payment)}`} />
                <StatLine total label="Savings" value={<CurrencyDisplay value={m.savings} colored />} />
                <StatLine label="Savings rate" value={pct(m.savings_rate)} />
              </div>
            </ChartCard>
            <ChartCard title="Expenses by category">
              <HBarChart data={m.categories.map((c) => ({ label: c.category, value: c.amount }))} />
            </ChartCard>
            <ChartCard title="Investments by category">
              <HBarChart data={m.investment_categories.map((c) => ({ label: c.category, value: c.amount }))} color={SERIES[3]} emptyTitle="No investment contributions" />
            </ChartCard>
          </div>
        </>
      )}
    </>
  );
}

function inrDelta(v: number | null) {
  if (v == null) return "";
  return `${v >= 0 ? "+" : "−"}${inr(Math.abs(v))}`;
}

function NetWorthReport() {
  const hist = useApi<HistoryPoint[]>("/api/analytics/networth-history");
  const pos = useApi<Position>("/api/analytics/position");
  const rows = (hist.data ?? []).map((h, i, arr) => ({ ...h, id: i, change: i > 0 ? h.net_worth - arr[i - 1].net_worth : null }));
  return (
    <>
      <div className="grid g-3">
        <MiniKPI label="Current net worth" value={inr(pos.data?.net_worth)} />
        <MiniKPI label="Total assets" value={inr(pos.data?.total_assets)} />
        <MiniKPI label="Total liabilities" value={inr(pos.data?.total_liabilities)} />
      </div>
      <section className="card section">
        <DataTable
          rows={rows}
          loading={hist.loading}
          initialSort={{ key: "month", dir: "desc" }}
          empty={<EmptyState title="No snapshots yet" description="Capture month-end snapshots from Accounts & Net Worth." />}
          columns={[
            { key: "month", header: "Month", render: (r) => fmtMonth(r.month, true) },
            { key: "snapshot_date", header: "Snapshot", render: (r) => fmtDate(r.snapshot_date) },
            { key: "total_assets", header: "Assets", align: "right", render: (r) => inr(r.total_assets) },
            { key: "total_liabilities", header: "Liabilities", align: "right", render: (r) => inr(r.total_liabilities) },
            { key: "net_worth", header: "Net worth", align: "right", render: (r) => <strong>{inr(r.net_worth)}</strong> },
            { key: "change", header: "Change vs previous snapshot", align: "right", render: (r) => (r.change == null ? "—" : <CurrencyDisplay value={r.change} signed colored />) },
          ]}
        />
      </section>
    </>
  );
}

function InvestmentReport() {
  const { data, loading } = useApi<Portfolio>("/api/analytics/portfolio");
  return (
    <>
      <div className="grid g-4">
        <MiniKPI label="Invested" value={inr(data?.totals.invested)} />
        <MiniKPI label="Current value" value={inr(data?.totals.current_value)} />
        <MiniKPI label="Gain / loss" value={<CurrencyDisplay value={data?.totals.gain} signed colored />} />
        <MiniKPI label="Return" value={pctSigned(data?.totals.return_pct)} />
      </div>
      <section className="card section">
        <DataTable
          rows={(data?.by_class ?? []).map((c, i) => ({ ...c, id: i }))}
          loading={loading}
          empty={<EmptyState title="No holdings" compact />}
          columns={[
            { key: "asset_class", header: "Asset class", render: (c) => titleCase(c.asset_class) },
            { key: "count", header: "Holdings", align: "right" , render: (c) => String(c.count) },
            { key: "invested", header: "Invested", align: "right", render: (c) => inr(c.invested) },
            { key: "current_value", header: "Current value", align: "right", render: (c) => inr(c.current_value) },
            { key: "gain", header: "Gain / loss", align: "right", render: (c) => <CurrencyDisplay value={c.gain} signed colored /> },
            { key: "return_pct", header: "Return", align: "right", render: (c) => pctSigned(c.return_pct) },
          ]}
        />
      </section>
    </>
  );
}

function ExpenseReport() {
  const [months, setMonths] = useState(12);
  const { data, loading } = useApi<{ total: number; from: string; rows: { category: string; total: number; personal: number; shared: number; count: number; share_pct: number | null; monthly_avg: number }[] }>(`/api/analytics/expense-report?months=${months}`);
  return (
    <>
      <div className="flex between wrap" style={{ marginBottom: 14 }}>
        <Segmented options={[{ value: 3, label: "3 months" }, { value: 6, label: "6 months" }, { value: 12, label: "12 months" }]} value={months} onChange={(v) => setMonths(Number(v))} />
        <span className="muted">Total {inr(data?.total)} since {fmtDate(data?.from)}</span>
      </div>
      <div className="grid g-main">
        <section className="card">
          <DataTable
            rows={(data?.rows ?? []).map((r, i) => ({ ...r, id: i }))}
            loading={loading}
            empty={<EmptyState title="No expenses in this period" compact />}
            columns={[
              { key: "category", header: "Category", render: (r) => <span className="cell-main">{r.category}</span> },
              { key: "total", header: "Total", align: "right", render: (r) => inr(r.total) },
              { key: "personal", header: "Personal", align: "right", render: (r) => inr(r.personal) },
              { key: "shared", header: "Shared", align: "right", render: (r) => inr(r.shared) },
              { key: "monthly_avg", header: "Monthly avg", align: "right", render: (r) => inr(r.monthly_avg) },
              { key: "share_pct", header: "Share", align: "right", render: (r) => pct(r.share_pct) },
              { key: "count", header: "Txns", align: "right", render: (r) => String(r.count) },
            ]}
          />
        </section>
        <ChartCard title="Top categories">
          <HBarChart data={(data?.rows ?? []).map((r) => ({ label: r.category, value: r.total }))} loading={loading} />
        </ChartCard>
      </div>
    </>
  );
}

function LoanReport() {
  const { data, loading } = useApi<LoanRow[]>("/api/analytics/loans");
  return (
    <section className="card">
      <DataTable
        rows={data}
        loading={loading}
        empty={<EmptyState title="No loans" compact />}
        columns={[
          { key: "name", header: "Loan", render: (l) => <span className="cell-main">{l.name}</span> },
          { key: "status", header: "Status", render: (l) => titleCase(l.status) },
          { key: "principal", header: "Principal", align: "right", render: (l) => inr(l.principal) },
          { key: "outstanding_principal", header: "Outstanding", align: "right", render: (l) => inr(l.outstanding_principal) },
          { key: "progress_pct", header: "Repaid", align: "right", render: (l) => pct(l.progress_pct, 0) },
          { key: "interest_rate", header: "Rate", align: "right", render: (l) => (l.interest_rate != null ? `${l.interest_rate}%` : "—") },
          { key: "emi_amount", header: "EMI", align: "right", render: (l) => inr(l.emi_amount) },
          { key: "total_paid", header: "Paid (recorded)", align: "right", render: (l) => inr(l.total_paid) },
          { key: "interest_paid", header: "Interest paid", align: "right", render: (l) => inr(l.interest_paid) },
        ]}
      />
    </section>
  );
}

function QualityReport() {
  const { data, loading, reload } = useApi<QualityCheck[]>("/api/analytics/quality");
  if (loading) return <LoadingState rows={6} />;
  const items = data ?? [];
  const icon = (s: string) => (s === "error" ? <XCircle size={16} className="neg" /> : s === "warning" ? <AlertTriangle size={16} style={{ color: "var(--warning)" }} /> : <Info size={16} style={{ color: "var(--teal)" }} />);
  return (
    <>
      <div className="grid g-3">
        <MiniKPI label="Errors" value={<span className={items.some((i) => i.severity === "error") ? "neg" : ""}>{items.filter((i) => i.severity === "error").length}</span>} sub="Likely incorrect figures" />
        <MiniKPI label="Warnings" value={items.filter((i) => i.severity === "warning").length} sub="Worth reviewing" />
        <MiniKPI label="Notes" value={items.filter((i) => i.severity === "info").length} sub="Informational" />
      </div>
      <section className="card section">
        <div className="card-head" style={{ paddingBottom: 10 }}>
          <div>
            <h3>Checks and reconciliation warnings</h3>
            <p>Read-only: nothing is changed automatically.</p>
          </div>
          <button className="btn sm no-print" onClick={reload}>Re-run</button>
        </div>
        {items.length === 0 ? (
          <EmptyState icon={CheckCircle2} title="All checks passed" />
        ) : (
          <div className="card-body">
            {items.map((c, i) => (
              <div key={i} className="stat-line" style={{ alignItems: "flex-start", justifyContent: "flex-start", gap: 12 }}>
                {icon(c.severity)}
                <div style={{ flex: 1 }}>
                  <div className="cell-main">
                    {c.title}
                    {c.count != null && <span className="muted"> · {c.count}</span>}
                  </div>
                  <div className="cell-sub">{c.detail}</div>
                </div>
                <span className="badge">{c.area}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
