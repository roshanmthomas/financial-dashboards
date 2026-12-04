"use client";
import Link from "next/link";
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Banknote,
  CalendarClock,
  Camera,
  HandCoins,
  Landmark,
  LifeBuoy,
  PiggyBank,
  Plus,
  Percent,
  Scale,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { useState } from "react";
import { CashFlowChart, DonutChart, NetWorthChart, PortfolioPerformanceChart } from "@/components/charts";
import { ObligationList, RecentTransactions } from "@/components/domain";
import { ConfirmationDialog, ResourceForm } from "@/components/forms";
import { toast } from "@/components/Toast";
import { Alert, ChartCard, CurrencyDisplay, ErrorState, KPICard, MiniKPI, PageHeader, Segmented, StatLine } from "@/components/ui";
import { mutate, useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr, isNum, pct, pctSigned, todayISO } from "@/lib/format";
import type { CashflowMonth, HistoryPoint, Obligation, Overview, Portfolio, Row } from "@/lib/types";

export default function OverviewPage() {
  const ov = useApi<Overview>("/api/analytics/overview");
  const hist = useApi<HistoryPoint[]>("/api/analytics/networth-history");
  const [range, setRange] = useState<6 | 12>(6);
  const cf = useApi<CashflowMonth[]>(`/api/analytics/cashflow?months=12`);
  const pf = useApi<Portfolio>("/api/analytics/portfolio");
  const obs = useApi<Obligation[]>("/api/obligations/upcoming?days=45");
  const txns = useApi<Row[]>("/api/transactions");
  const [adding, setAdding] = useState(false);
  const [snap, setSnap] = useState(false);

  const k = ov.data?.kpis;
  const s = ov.data?.secondary;
  const p = ov.data?.position;
  const loading = ov.loading;
  const prevNote = ov.data?.previous_snapshot_date ? `vs ${fmtDate(ov.data.previous_snapshot_date, true)} snapshot` : "No earlier snapshot to compare";
  const mtd = ov.data ? `${fmtMonth(ov.data.month, true)} to date` : "";

  const upcoming = (obs.data ?? []).filter((o) => o.status !== "paid");

  return (
    <>
      <PageHeader
        title="Financial position"
        description={ov.data ? <>As of {fmtDate(ov.data.as_of)}. All figures are calculated from your recorded data.</> : "Loading your position…"}
        actions={
          <>
            <button className="btn" onClick={() => setSnap(true)}>
              <Camera size={15} /> Capture snapshot
            </button>
            <button className="btn primary" onClick={() => setAdding(true)}>
              <Plus size={15} /> Add transaction
            </button>
          </>
        }
      />
      {ov.error && <ErrorState message={ov.error} onRetry={ov.reload} />}

      {/* A. Primary KPIs */}
      <div className="grid g-6">
        <KPICard title="Total Net Worth" icon={Scale} value={k?.net_worth.value} comparison={k?.net_worth.comparison} spark={k?.net_worth.spark} loading={loading} note={k?.net_worth.comparison ? prevNote : "Assets − liabilities"} />
        <KPICard title="Total Investments" icon={TrendingUp} tone="teal" value={k?.total_investments.value} comparison={k?.total_investments.comparison} spark={k?.total_investments.spark} loading={loading} note={k?.total_investments.comparison ? prevNote : "Holdings, ULIPs, EPF/PPF/NPS, deposits"} />
        <KPICard title="Total Assets" icon={Wallet} value={k?.total_assets.value} comparison={k?.total_assets.comparison} spark={k?.total_assets.spark} loading={loading} note={k?.total_assets.comparison ? prevNote : "Incl. receivables"} />
        <KPICard title="Total Liabilities" icon={Landmark} tone="gold" value={k?.total_liabilities.value} comparison={k?.total_liabilities.comparison} lowerIsBetter spark={k?.total_liabilities.spark} loading={loading} note={k?.total_liabilities.comparison ? prevNote : "Loans, cards, payables"} />
        <KPICard title="Monthly Income" icon={ArrowDownCircle} tone="teal" value={k?.monthly_income.value} comparison={k?.monthly_income.comparison} spark={k?.monthly_income.spark} loading={loading} note={k?.monthly_income.comparison ? `${mtd} vs last month` : mtd} />
        <KPICard title="Monthly Expenses" icon={ArrowUpCircle} tone="gold" value={k?.monthly_expenses.value} comparison={k?.monthly_expenses.comparison} lowerIsBetter spark={k?.monthly_expenses.spark} loading={loading} note={k?.monthly_expenses.comparison ? `${mtd} vs last month` : mtd} />
      </div>

      {/* B. Secondary KPIs */}
      <div className="grid g-6 section">
        <MiniKPI icon={PiggyBank} label="Monthly savings" value={<CurrencyDisplay value={s?.monthly_savings} colored />} sub={isNum(s?.last_month_savings) ? `Last month ${inr(s!.last_month_savings)}` : "Income − spend − investing − EMIs"} />
        <MiniKPI icon={Percent} label="Savings rate" value={pct(s?.savings_rate)} sub={isNum(s?.last_month_savings_rate) ? `Last month ${pct(s!.last_month_savings_rate)}` : "Share of income kept"} />
        <MiniKPI icon={CalendarClock} label="Monthly SIP commitments" value={s?.sip_commitments != null ? inr(s.sip_commitments) : "—"} sub={s?.sip_count ? `${s.sip_count} active SIP${s.sip_count > 1 ? "s" : ""}` : "No active SIPs"} />
        <MiniKPI icon={HandCoins} label="Total receivables" value={inr(s?.receivables)} sub="Owed to you, net of settlements" />
        <MiniKPI icon={Banknote} label="Outstanding loans" value={inr(s?.loan_outstanding)} sub="Principal outstanding" />
        <MiniKPI icon={LifeBuoy} label="Emergency fund" value={s?.emergency_fund != null ? inr(s.emergency_fund) : "Not set"} sub={s?.emergency_fund != null ? "Flagged accounts" : <Link href="/accounts">Flag an account</Link>} />
      </div>

      {/* C + D */}
      <div className="grid g-main section">
        <ChartCard title="Net Worth Trend" subtitle="Total assets, liabilities and net worth from month-end snapshots">
          <NetWorthChart history={hist.data} loading={hist.loading} />
        </ChartCard>
        <ChartCard title="Asset Allocation" subtitle="Tracked assets by category (excludes insurance cover and receivables)">
          <DonutChart
            loading={loading}
            data={(p?.allocation ?? []).map((a) => ({ key: a.key, label: a.label, value: a.value }))}
            centerLabel="Total tracked"
            emptyTitle="No assets recorded"
            emptyDescription="Add accounts, holdings or ULIP fund values to see your allocation."
          />
        </ChartCard>
      </div>

      {/* E + G */}
      <div className="grid g-main section">
        <ChartCard
          title="Monthly Income vs Expenses"
          subtitle="Investments and loan payments shown separately from spending; transfers excluded"
          action={<Segmented options={[{ value: 6, label: "6M" }, { value: 12, label: "12M" }]} value={range} onChange={(v) => setRange(v as 6 | 12)} />}
        >
          <CashFlowChart months={cf.data?.slice(-range)} loading={cf.loading} />
        </ChartCard>
        <ChartCard
          title="Upcoming Obligations"
          subtitle="Next 45 days from confirmed schedules"
          action={<Link href="/obligations" className="small">View all</Link>}
          footer={
            upcoming.length ? (
              <span>
                {upcoming.length} due · total <strong className="num">{inr(upcoming.reduce((a, o) => a + o.amount, 0))}</strong>
                {upcoming.some((o) => o.estimated) && " · includes estimates"}
              </span>
            ) : undefined
          }
        >
          <ObligationList items={upcoming} loading={obs.loading} />
        </ChartCard>
      </div>

      {/* F */}
      <div className="grid g-main section">
        <ChartCard title="Portfolio Performance" subtitle="Invested amount against current market value for stocks, ETFs and mutual funds">
          <PortfolioPerformanceChart history={hist.data} byClass={pf.data?.by_class} loading={pf.loading} />
        </ChartCard>
        <ChartCard title="Portfolio Summary" subtitle={pf.data?.totals.count ? `${pf.data.totals.count} holdings` : "No holdings yet"} action={<Link href="/investments" className="small">Details</Link>}>
          <div className="stat-list">
            <StatLine label="Invested amount" value={inr(pf.data?.totals.invested)} />
            <StatLine label="Current value" value={inr(pf.data?.totals.current_value)} />
            <StatLine label="Unrealised gain / loss" value={<CurrencyDisplay value={pf.data?.totals.gain} signed colored />} />
            <StatLine label="Return" value={<span className={isNum(pf.data?.totals.return_pct) ? (pf.data!.totals.return_pct! >= 0 ? "pos" : "neg") : ""}>{pctSigned(pf.data?.totals.return_pct)}</span>} />
          </div>
          {!!pf.data?.totals.valued_at_cost_count && (
            <div className="mt-2">
              <Alert tone="warning">
                {pf.data.totals.valued_at_cost_count} holding(s) have no current price and are valued at cost.
              </Alert>
            </div>
          )}
        </ChartCard>
      </div>

      {/* H */}
      <section className="card section">
        <div className="card-head" style={{ paddingBottom: 12 }}>
          <div>
            <h3>Recent Transactions</h3>
            <p>Latest activity across your accounts</p>
          </div>
          <Link href="/transactions" className="btn sm">
            View all
          </Link>
        </div>
        <RecentTransactions rows={txns.data?.slice(0, 8)} loading={txns.loading} />
      </section>

      {adding && <ResourceForm resource="transactions" onClose={() => setAdding(false)} />}
      {snap && (
        <ConfirmationDialog
          title="Capture net-worth snapshot"
          confirmLabel="Capture snapshot"
          message={
            <>
              <p style={{ marginTop: 0 }}>
                Records today&apos;s totals ({inr(p?.total_assets)} assets, {inr(p?.total_liabilities)} liabilities) and each account&apos;s balance as a snapshot dated{" "}
                <strong>{fmtDate(todayISO())}</strong>.
              </p>
              <p className="muted" style={{ marginBottom: 0 }}>
                Snapshots build the Net Worth Trend and month-on-month comparisons. If one already exists for today you will be asked before it is replaced.
              </p>
            </>
          }
          onConfirm={async () => {
            const r = await mutate<{ status: string }>("/api/snapshots/capture", "POST", { snapshot_date: todayISO() });
            if (r.status === "exists") {
              toast("A snapshot for today already exists. Replace it from Accounts & Net Worth.", "error");
            } else toast("Snapshot captured");
          }}
          onClose={() => setSnap(false)}
        />
      )}
    </>
  );
}
