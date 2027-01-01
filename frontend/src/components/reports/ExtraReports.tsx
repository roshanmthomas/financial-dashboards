"use client";
/**
 * v29.22 reports: Income, Liabilities and Reconciliation, plus CSV / JSON
 * export of any report's source data. Every figure comes straight from the
 * existing analytics endpoints; nothing is recomputed here.
 */
import { Download, FileJson } from "lucide-react";
import { DataTable } from "@/components/DataTable";
import { SavingsRateChart, SimpleLineChart, DonutChart } from "@/components/charts";
import { ChartCard, EmptyState, LoadingState, StatLine, StatusBadge } from "@/components/ui";
import { StatTile } from "@/components/visuals";
import { api, useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr, pct } from "@/lib/format";
import { MonthPicker, useGlobalMonth } from "@/lib/month";
import type { CashflowMonth } from "@/lib/types";
import type { CloseData, ReconRow } from "@/lib/money";
import { ArrowDownCircle, Landmark, Percent, Scale } from "lucide-react";

/** Which API responses each report is built from (exported as-is). */
export function reportSources(tab: string, month: string): string[] {
  switch (tab) {
    case "monthly":
      return [`/api/analytics/month-summary?month=${month}`];
    case "networth":
      return ["/api/analytics/networth-history", "/api/analytics/position"];
    case "investments":
      return ["/api/analytics/portfolio"];
    case "expenses":
      return ["/api/analytics/expense-report?months=12", `/api/money/monthly-expense?month=${month}`];
    case "income":
      return ["/api/analytics/cashflow?months=12"];
    case "loans":
    case "liabilities":
      return ["/api/analytics/position", "/api/analytics/loans", "/api/analytics/credit", "/api/analytics/people"];
    case "reconciliation":
      return [`/api/money/close?month=${month}`];
    case "quality":
      return ["/api/analytics/quality"];
    default:
      return [];
  }
}

function download(name: string, body: string, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Flattens the first list found in a response into CSV rows. */
function toCsv(data: unknown): string {
  const findList = (v: unknown): Record<string, unknown>[] | null => {
    if (Array.isArray(v)) return v.filter((x) => x && typeof x === "object") as Record<string, unknown>[];
    if (v && typeof v === "object") {
      for (const key of ["rows", "accounts", "items", "months", "holdings", "groups"]) {
        const inner = (v as Record<string, unknown>)[key];
        if (Array.isArray(inner)) return inner as Record<string, unknown>[];
      }
      return [v as Record<string, unknown>];
    }
    return null;
  };
  const rows = findList(data) ?? [];
  const cols = Array.from(new Set(rows.flatMap((r) => Object.keys(r).filter((k) => typeof r[k] !== "object" || r[k] === null))));
  const esc = (x: unknown) => `"${String(x ?? "").replace(/"/g, '""')}"`;
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
}

export function ReportExport({ tab }: { tab: string }) {
  const [month] = useGlobalMonth();
  const run = async (kind: "csv" | "json") => {
    const sources = reportSources(tab, month);
    const results = await Promise.all(sources.map((s) => api<unknown>(s).catch(() => null)));
    const stamp = `${tab}-${month}`;
    if (kind === "json") {
      const body = Object.fromEntries(sources.map((s, i) => [s, results[i]]));
      download(`kosh-report-${stamp}.json`, JSON.stringify({ exported_by: "Kosh", report: tab, month, data: body }, null, 2), "application/json");
    } else {
      download(`kosh-report-${stamp}.csv`, toCsv(results[0]), "text/csv");
    }
  };
  return (
    <div className="flex no-print" style={{ gap: 8 }}>
      <button className="btn sm" onClick={() => run("csv")}>
        <Download size={14} /> CSV
      </button>
      <button className="btn sm" onClick={() => run("json")}>
        <FileJson size={14} /> JSON
      </button>
    </div>
  );
}

export function IncomeReport() {
  const { data, loading } = useApi<CashflowMonth[]>("/api/analytics/cashflow?months=12");
  const months = (data ?? []).filter((m) => m.txn_count > 0);
  if (loading && !data) return <LoadingState height={300} />;
  if (!months.length) return <div className="card section"><EmptyState title="No income recorded yet" description="Months appear here once income is recorded. Missing months are never filled in." /></div>;
  const total = months.reduce((s, m) => s + m.income, 0);
  const avg = total / months.length;
  const best = [...months].sort((a, b) => b.income - a.income)[0];
  return (
    <div className="section">
      <div className="grid g-3">
        <StatTile icon={ArrowDownCircle} tone="teal" label={`Income, ${months.length} recorded month${months.length === 1 ? "" : "s"}`} value={inr(total)} />
        <StatTile icon={Scale} tone="ink" label="Average per recorded month" value={inr(avg)} sub="Only months with records count" />
        <StatTile icon={Percent} tone="olive" label="Highest month" value={inr(best.income)} sub={fmtMonth(best.month, true)} />
      </div>
      <div className="grid g-2 section">
        <ChartCard title="Income by month" subtitle="Recorded income only; months with no records are left out, not shown as zero">
          <SimpleLineChart data={months.map((m) => ({ month: m.month, income: m.income }))} xKey="month" yKey="income" name="Income" xFormatter={(m) => fmtMonth(m)} />
        </ChartCard>
        <ChartCard title="Savings rate" subtitle="Saved ÷ income, per month">
          <SavingsRateChart months={months} />
        </ChartCard>
      </div>
      <ChartCard title="Income and what it covered" className="section">
        <DataTable
          dense
          rows={months.map((m) => ({ ...m, id: m.month }))}
          columns={[
            { key: "month", header: "Month", render: (m) => fmtMonth(m.month, true) },
            { key: "income", header: "Income", align: "right", render: (m) => inr(m.income) },
            { key: "expenses", header: "Expenses", align: "right", render: (m) => inr(m.expenses) },
            { key: "investment", header: "Invested", align: "right", render: (m) => inr(m.investment) },
            { key: "loan_payment", header: "Loan payments", align: "right", render: (m) => inr(m.loan_payment) },
            { key: "savings_rate", header: "Savings rate", align: "right", render: (m) => pct(m.savings_rate) },
          ]}
        />
      </ChartCard>
    </div>
  );
}

type Position = { liability_breakdown: Record<string, number>; total_liabilities: number; total_assets: number; loan_outstanding: number; card_outstanding: number; payables: number };
type LoanRow = { id: number; name: string; lender: string | null; outstanding_principal: number; emi_amount: number | null; interest_rate: number | null; end_date: string | null; for_person_id: number | null };

export function LiabilityReport() {
  const pos = useApi<Position>("/api/analytics/position");
  const loans = useApi<LoanRow[]>("/api/analytics/loans");
  const credit = useApi<{ totals: { outstanding: number; total_limit: number; utilisation_pct: number | null; emi_balance: number } }>("/api/analytics/credit");
  const p = pos.data;
  if (pos.loading && !p) return <LoadingState height={300} />;
  if (!p) return null;
  const labels: Record<string, string> = { loans: "Loans (principal)", credit_cards: "Credit cards", payables: "Owed to people", overdrafts: "Overdrafts" };
  const slices = Object.entries(p.liability_breakdown).map(([k, v]) => ({ key: k, label: labels[k] ?? k, value: v }));
  return (
    <div className="section">
      <div className="grid g-3">
        <StatTile icon={Landmark} tone="neg" label="Total liabilities" value={inr(p.total_liabilities)} />
        <StatTile icon={Scale} tone="ink" label="Debt as a share of assets" value={p.total_assets ? pct((p.total_liabilities / p.total_assets) * 100) : "—"} />
        <StatTile icon={Percent} tone="ochre" label="Card utilisation" value={pct(credit.data?.totals.utilisation_pct)} sub={credit.data ? `${inr(credit.data.totals.outstanding)} of ${inr(credit.data.totals.total_limit)} (shared limits once per bank)` : undefined} />
      </div>
      <div className="grid g-main section">
        <ChartCard title="Loans" subtitle="Outstanding principal, as Loans & EMIs shows it">
          <DataTable
            dense
            rows={loans.data ?? []}
            loading={loans.loading}
            empty="No loans"
            columns={[
              { key: "name", header: "Loan", render: (l) => <div><div className="cell-main">{l.name}</div><div className="cell-sub">{l.lender ?? ""}{l.for_person_id ? " · taken for a friend" : ""}</div></div> },
              { key: "outstanding_principal", header: "Outstanding", align: "right", render: (l) => inr(l.outstanding_principal) },
              { key: "emi_amount", header: "EMI", align: "right", render: (l) => inr(l.emi_amount) },
              { key: "interest_rate", header: "Rate", align: "right", render: (l) => (l.interest_rate != null ? `${l.interest_rate}%` : "—") },
              { key: "end_date", header: "Ends", render: (l) => (l.end_date ? fmtDate(l.end_date, true) : "—") },
            ]}
          />
        </ChartCard>
        <ChartCard title="What you owe, by type">
          <DonutChart data={slices} centerLabel="Liabilities" />
          {!!credit.data?.totals.emi_balance && (
            <div className="stat-list" style={{ marginTop: 8 }}>
              <StatLine label="Card EMI balance (inside card outstanding)" value={inr(credit.data.totals.emi_balance)} />
            </div>
          )}
        </ChartCard>
      </div>
    </div>
  );
}

const RECON_LABEL: Record<ReconRow["status"], [string, string]> = {
  ok: ["Matched", "positive"],
  missing: ["Needs balances", "warning"],
  untracked_out: ["Money out not recorded", "negative"],
  untracked_in: ["Money in not recorded", "info"],
};

export function ReconciliationReport() {
  const [month, setMonth] = useGlobalMonth();
  const { data, loading } = useApi<CloseData>(`/api/money/close?month=${month}`);
  if (loading && !data) return <LoadingState height={300} />;
  if (!data) return null;
  return (
    <div className="section">
      <div style={{ marginBottom: 14 }}><MonthPicker month={month} onChange={setMonth} futureMonths={0} /></div>
      <div className="grid g-3">
        <StatTile icon={Scale} tone="teal" label="Accounts reconciled" value={`${data.reconciled_count} / ${data.accounts.length}`} sub={fmtMonth(data.month, true)} />
        <StatTile icon={ArrowDownCircle} tone="neg" label="Out with no record" value={inr(data.untracked_out)} />
        <StatTile icon={Percent} tone="ink" label="Money out explained" value={pct(data.tracked_pct)} />
      </div>
      <ChartCard title="Opening + in − out = expected closing" subtitle="Compared with the actual closing balance, per bank account (same figures as Month-end Close)" className="section">
        <DataTable
          dense
          rows={data.accounts.map((a) => ({ ...a, id: a.account_id }))}
          columns={[
            { key: "name", header: "Account", render: (r) => <div><div className="cell-main">{r.name}</div><div className="cell-sub">{r.institution ?? r.kind}</div></div> },
            { key: "opening", header: "Opening", align: "right", render: (r) => inr(r.opening) },
            { key: "money_in", header: "+ In", align: "right", render: (r) => inr(r.money_in) },
            { key: "money_out", header: "− Out", align: "right", render: (r) => inr(r.money_out) },
            { key: "expected", header: "= Expected", align: "right", render: (r) => inr(r.expected) },
            { key: "closing", header: "Actual", align: "right", render: (r) => inr(r.closing) },
            { key: "gap", header: "Difference", align: "right", render: (r) => <span className={r.gap && Math.abs(r.gap) > 0.5 ? "neg" : "pos"}>{inr(r.gap)}</span> },
            { key: "status", header: "Status", render: (r) => <StatusBadge tone={RECON_LABEL[r.status][1]} label={RECON_LABEL[r.status][0]} /> },
          ]}
        />
      </ChartCard>
    </div>
  );
}
