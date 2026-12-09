"use client";
import { FinancialStory } from "@/components/showcase/Showcase";
import { IncomeReport, LiabilityReport, ReconciliationReport, ReportExport } from "@/components/reports/ExtraReports";
import { assetsBd, liabilitiesBd, listBd, netWorthBd } from "@/lib/breakdowns";
import { useGlobalMonth } from "@/lib/month";
import { AlertTriangle, CheckCircle2, Coins, Info, Landmark, Percent, Printer, ScrollText, TrendingUp, Wallet, XCircle } from "lucide-react";
import { Insight } from "@/components/Insight";
import { StatTile } from "@/components/visuals";
import { useState } from "react";
import { HBarChart, NetWorthChart, SERIES, WaterfallChart } from "@/components/charts";
import { DataTable } from "@/components/DataTable";
import { ChartCard, CurrencyDisplay, EmptyState, LoadingState, PageHeader, Segmented, StatLine, Tabs } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr, monthKey, pct, pctSigned, shiftMonth, titleCase } from "@/lib/format";
import type { HistoryPoint, LoanRow, MonthSummary, Portfolio, Position, QualityCheck } from "@/lib/types";

type Tab = "monthly" | "networth" | "investments" | "expenses" | "income" | "loans" | "liabilities" | "reconciliation" | "quality";

export default function ReportsPage() {
  const [tab, setTab] = useState<Tab>("monthly");
  return (
    <>
      <PageHeader
        title="Reports & Audit"
        description="Printable reports built from your records, plus data-quality and reconciliation checks."
        actions={
          <div className="flex" style={{ gap: 8 }}>
            <ReportExport tab={tab} />
            <button className="btn sm" onClick={() => window.print()}><Printer size={15} /> PDF / print</button>
          </div>
        }
      />
      <div className="no-print">
        <Tabs
          tabs={[
            { value: "monthly", label: "Monthly report" },
            { value: "networth", label: "Net worth" },
            { value: "investments", label: "Investments" },
            { value: "expenses", label: "Expenses" },
            { value: "income", label: "Income" },
            { value: "loans", label: "Loans" },
            { value: "liabilities", label: "Liabilities" },
            { value: "reconciliation", label: "Reconciliation" },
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
      {tab === "income" && <IncomeReport />}
      {tab === "liabilities" && <LiabilityReport />}
      {tab === "reconciliation" && <ReconciliationReport />}
    </>
  );
}

function MonthlyReport() {
  const [month, setMonth] = useGlobalMonth();
  const { data: m, loading } = useApi<MonthSummary>(`/api/analytics/month-summary?month=${month}`);
  const prev = useApi<MonthSummary>(`/api/analytics/month-summary?month=${shiftMonth(month, -1)}`).data;
  const delta = (a?: number, b?: number) => (a != null && b != null && prev && prev.txn_count > 0 ? a - b : null);
  return (
    <>
      <div className="flex" style={{ marginBottom: 14 }}>
        <button className="btn sm no-print" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
        <strong key={month} className="serif month-flip" style={{ fontSize: 18, minWidth: 160, textAlign: "center" }}>{fmtMonth(month, true)}</strong>
        <button className="btn sm no-print" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">›</button>
      </div>
      <div className="no-print" style={{ marginBottom: 16 }}>
        <FinancialStory month={month} />
      </div>
      {loading ? <LoadingState /> : !m || m.txn_count === 0 ? (
        <div className="card"><EmptyState title="No transactions in this month" /></div>
      ) : (
        <>
          {(() => {
            const top = [...m.categories].sort((a, b) => b.amount - a.amount)[0];
            const d = delta(m.expenses, prev?.expenses);
            const mon = fmtMonth(month, true).split(" ")[0];
            return (
              <Insight
                icon={ScrollText}
                eyebrow={`${fmtMonth(month, true)} in one line`}
                tone={m.savings < 0 ? "neg" : "teal"}
                headline={
                  <>
                    In {mon} you earned <b>{inr(m.income)}</b> and saved <b className={m.savings >= 0 ? "pos" : "neg"}>{inr(m.savings)}</b>
                    {m.savings_rate != null && <> ({pct(m.savings_rate, 0)})</>}.
                    {" "}Spending was {inr(m.expenses)}
                    {d != null && Math.abs(d) >= 1 ? <>, <b className={d <= 0 ? "pos" : "neg"}>{inr(Math.abs(d))} {d <= 0 ? "less" : "more"}</b> than the month before</> : null}
                    {top ? <>, led by <b>{top.category}</b></> : null}.
                  </>
                }
                facts={[
                  m.investment > 0 && { label: "Invested", value: inr(m.investment) },
                  m.loan_payment > 0 && { label: "Loan payments", value: inr(m.loan_payment) },
                ]}
              />
            );
          })()}
          <div className="section">
            <ChartCard title="Where the month's income went" subtitle="Income, then each outflow, down to what you kept">
              <WaterfallChart month={m} loading={loading} />
            </ChartCard>
          </div>
          <div className="grid g-3 section">
            <ChartCard title="Summary" subtitle={`${m.txn_count} transactions`}>
              <div className="stat-list">
                <StatLine label="Income" value={inr(m.income)} sub={delta(m.income, prev?.income) != null ? `${inrDelta(delta(m.income, prev?.income))} vs prior` : undefined} />
                <StatLine label="Expenses" value={`− ${inr(m.expenses)}`} />
                <StatLine label="Investment contributions" value={`− ${inr(m.investment)}`} />
                <StatLine label="Loan payments" value={`− ${inr(m.loan_payment)}`} />
                <StatLine label="Left after all of the above" value={<CurrencyDisplay value={m.cash_left ?? m.savings} colored />} />
                <StatLine total label="Saved" value={<CurrencyDisplay value={m.savings} colored />} sub="Invested + loan principal + kept in the bank" />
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
        <StatTile breakdown={netWorthBd(pos.data)} icon={Wallet} tone="ink" label="Current net worth" value={inr(pos.data?.net_worth)} />
        <StatTile breakdown={assetsBd(pos.data)} icon={TrendingUp} tone="teal" label="Total assets" value={inr(pos.data?.total_assets)} />
        <StatTile breakdown={liabilitiesBd(pos.data)} icon={Landmark} tone="neg" label="Total liabilities" value={inr(pos.data?.total_liabilities)} />
      </div>
      {(hist.data?.length ?? 0) > 1 && (
        <div className="section">
          <ChartCard title="Net worth over time" subtitle="From your month-end snapshots">
            <NetWorthChart history={hist.data} loading={hist.loading} height={260} />
          </ChartCard>
        </div>
      )}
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
        <StatTile breakdown={listBd("Invested, by type", (data?.by_class ?? []).map((c) => ({ label: c.asset_class.replace("_", " "), amount: c.invested })), data?.totals.invested)} icon={Coins} tone="slate" label="Invested" value={inr(data?.totals.invested)} />
        <StatTile breakdown={listBd("Current value, by type", (data?.by_class ?? []).map((c) => ({ label: c.asset_class.replace("_", " "), amount: c.current_value })), data?.totals.current_value)} icon={Wallet} tone="ink" label="Current value" value={inr(data?.totals.current_value)} />
        <StatTile icon={TrendingUp} tone={(data?.totals.gain ?? 0) >= 0 ? "teal" : "neg"} label="Gain / loss" value={<CurrencyDisplay value={data?.totals.gain} signed colored />} />
        <StatTile icon={Percent} tone="olive" label="Return" value={<span className={(data?.totals.return_pct ?? 0) >= 0 ? "pos" : "neg"}>{pctSigned(data?.totals.return_pct)}</span>} />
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
        <StatTile icon={XCircle} tone={items.some((i) => i.severity === "error") ? "neg" : "teal"} label="Errors" value={String(items.filter((i) => i.severity === "error").length)} sub="Likely incorrect figures" />
        <StatTile icon={AlertTriangle} tone={items.some((i) => i.severity === "warning") ? "warn" : "teal"} label="Warnings" value={String(items.filter((i) => i.severity === "warning").length)} sub="Worth reviewing" />
        <StatTile icon={Info} tone="slate" label="Notes" value={String(items.filter((i) => i.severity === "info").length)} sub="Informational" />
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
