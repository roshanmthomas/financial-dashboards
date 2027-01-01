"use client";
import { Achievements, FinancialStory, WealthTimeline } from "@/components/showcase/Showcase";
import { CountUp } from "@/lib/motion";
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
  TrendingUp,
  Wallet,
} from "lucide-react";
import { useState } from "react";
import { CashFlowChart, DonutChart, NetWorthChart, PortfolioPerformanceChart, SavingsRateChart } from "@/components/charts";
import { ObligationList, RecentTransactions } from "@/components/domain";
import { openQuickAdd } from "@/components/AppShell";
import { ConfirmationDialog } from "@/components/forms";
import { toast } from "@/components/Toast";
import { EveryRupeeRow } from "@/components/EveryRupee";
import { Insight } from "@/components/Insight";
import { Alert, ChartCard, CurrencyDisplay, ErrorState, KPICard, MiniKPI, PageHeader, Segmented, Sparkline, StatLine, TrendIndicator } from "@/components/ui";
import { mutate, useApi } from "@/lib/api";
import { useGlobalMonth } from "@/lib/month";
import { fmtDate, fmtMonth, inr, isNum, monthKey, pct, pctSigned, todayISO } from "@/lib/format";
import type { CashflowMonth, HistoryPoint, LoanRow, MonthSummary, Obligation, Overview, Portfolio, Row } from "@/lib/types";
import type { MoneyFlow } from "@/lib/money";
import { Explain, lines } from "@/components/Explain";
import { assetsBd, calcBd, investmentsBd, leftBd, liabilitiesBd, listBd, netWorthBd, savedBd, type PlanLike } from "@/lib/breakdowns";

export default function OverviewPage() {
  // v29.25: Overview follows the header month. A past month shows that month's
  // income, spends and plan; wealth comes from its month-end snapshot if recorded.
  const [gMonth, setGMonth] = useGlobalMonth();
  const curMonth = monthKey();
  const past = gMonth < curMonth;
  const mq = past ? `?month=${gMonth}` : "";
  const ov = useApi<Overview>(`/api/analytics/overview${mq}`);
  const hist = useApi<HistoryPoint[]>("/api/analytics/networth-history");
  const [range, setRange] = useState<6 | 12>(6);
  const cf = useApi<CashflowMonth[]>(`/api/analytics/cashflow?months=12`);
  const pf = useApi<Portfolio>("/api/analytics/portfolio");
  const obs = useApi<Obligation[]>("/api/obligations/upcoming?days=45");
  const txns = useApi<Row[]>("/api/transactions?limit=8");
  const [snap, setSnap] = useState(false);
  // v29.18: data behind the hover breakdowns
  const plan = useApi<PlanLike>(`/api/money/plan${mq}`).data;
  const msum = useApi<MonthSummary>(`/api/analytics/month-summary${mq}`).data;
  const flowNow = useApi<MoneyFlow>(`/api/money/flow${mq}`).data;
  const loansBd = useApi<LoanRow[]>("/api/analytics/loans").data;
  const sipsBd = useApi<{ sips: { name: string; monthly_equivalent: number; status: string }[] }>("/api/analytics/sips").data;

  const k = ov.data?.kpis;
  const s = ov.data?.secondary;
  const p = ov.data?.position;
  const loading = ov.loading;
  const prevNote = ov.data?.previous_snapshot_date ? `vs ${fmtDate(ov.data.previous_snapshot_date, true)} snapshot` : "No earlier snapshot to compare";
  const mtd = ov.data ? `${fmtMonth(ov.data.month, true)} to date` : "";

  const upcoming = (obs.data ?? []).filter((o) => o.status !== "paid");

  const retirementParts = (p?.allocation ?? []).filter((a) => ["epf", "ppf", "nps"].includes(a.key) && a.value > 0);
  const retirement = { parts: retirementParts, total: retirementParts.reduce((t, a) => t + a.value, 0) };

  /** The story: how net worth moved, how much of income was kept, what dominates and what is due. */
  const overdue = upcoming.filter((o) => o.status === "overdue");
  const biggest = [...(p?.allocation ?? [])].sort((a, b) => b.value - a.value)[0];
  const nwChange = k?.net_worth.comparison;
  const rate = s?.savings_rate;
  const lastRate = s?.last_month_savings_rate;
  const headline = !k ? null : (
    <>
      {nwChange ? (
        <>
          Your net worth {nwChange.change >= 0 ? "grew" : "fell"} by <b className={nwChange.change >= 0 ? "pos" : "neg"}>{inr(Math.abs(nwChange.change))}</b>
          {nwChange.change_pct != null && <> ({pct(Math.abs(nwChange.change_pct))})</>} since your {fmtDate(ov.data!.previous_snapshot_date, true)} snapshot
        </>
      ) : (
        <>Your net worth stands at <b>{inr(k.net_worth.value)}</b></>
      )}
      {isNum(rate) && (k.monthly_income.value ?? 0) > 0 ? (
        <>
          , and you {past ? "kept" : "have kept"} <b>{pct(rate, 0)}</b> of {past ? `${fmtMonth(ov.data!.month, true)}'s income` : <>this month&apos;s income so far</>}
          {isNum(lastRate) ? <> (last month {pct(lastRate, 0)})</> : null}.
        </>
      ) : (
        "."
      )}
      {overdue.length > 0 && (
        <>
          {" "}
          <span className="neg">{overdue.length === 1 ? "One payment is" : `${overdue.length} payments are`} overdue.</span>
        </>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        title="Financial position"
        description={ov.data ? <>{past ? <>{fmtMonth(ov.data.month, true)}, as of {fmtDate(ov.data.as_of)}.</> : <>As of {fmtDate(ov.data.as_of)}.</>} All figures are calculated from your recorded data.</> : "Loading your position…"}
        actions={
          <>
            <button className="btn" onClick={() => setSnap(true)}>
              <Camera size={15} /> Capture snapshot
            </button>
            <button className="btn primary" onClick={openQuickAdd}>
              <Plus size={15} /> Add transaction
            </button>
          </>
        }
      />
      {ov.error && <ErrorState message={ov.error} onRetry={ov.reload} />}
      {past && ov.data?.is_past_month && (
        <div className="section" style={{ marginTop: 0 }}>
          <Alert tone="info">
            Showing <b>{fmtMonth(ov.data.month, true)}</b>: income, spending and what was left are for that month.{" "}
            {ov.data.position_basis === "snapshot"
              ? <>Net worth, assets and debts are from your {fmtDate(ov.data.position_snapshot_date, true)} snapshot.</>
              : <>No snapshot was captured that month, so net worth, assets and debts are today&apos;s.</>}{" "}
            <button className="link-btn" onClick={() => setGMonth(curMonth)}>Back to this month</button>
          </Alert>
        </div>
      )}
      <Insight
        loading={loading && !ov.data}
        headline={headline}
        tone={overdue.length ? "warn" : nwChange && nwChange.change < 0 ? "neg" : "teal"}
        facts={[
          biggest && p && p.tracked_assets > 0 && { label: "Biggest asset", value: `${biggest.label} · ${pct((biggest.value / p.tracked_assets) * 100, 0)}` },
          p && p.total_assets > 0 && { label: "Debt vs assets", value: pct((p.total_liabilities / p.total_assets) * 100, 0), tone: p.total_liabilities / p.total_assets > 0.5 ? "warn" : undefined },
          upcoming.length > 0 && { label: "Due in 45 days", value: inr(upcoming.reduce((a, o) => a + o.amount, 0)), tone: overdue.length ? "neg" : undefined },
          isNum(pf.data?.totals.return_pct) && { label: "Portfolio return", value: pctSigned(pf.data!.totals.return_pct), tone: pf.data!.totals.return_pct! >= 0 ? "pos" : "neg" },
        ]}
      />

      {/* A. Hero: net worth with assets, liabilities and investments */}
      <section className="hero">
        <div className="hero-main">
          <div className="hero-label">Total Net Worth</div>
          {loading ? (
            <div className="skeleton" style={{ height: 44, width: 260, opacity: 0.25 }} />
          ) : (
            <Explain block breakdown={netWorthBd(p)}>
              <div className="hero-value num">
                <CountUp>{inr(k?.net_worth.value)}</CountUp>
              </div>
            </Explain>
          )}
          <div className="hero-sub">
            {k?.net_worth.comparison ? <TrendIndicator comparison={k.net_worth.comparison} showAmount /> : null}
            <span>{k?.net_worth.comparison ? prevNote : "Capture a month-end snapshot to start tracking change"}</span>
          </div>
          {p && p.total_assets > 0 && (
            <div className="hero-bar" aria-label="Liabilities as a share of assets">
              <div style={{ width: `${Math.min(100, (p.total_liabilities / p.total_assets) * 100)}%` }} />
            </div>
          )}
          {p && p.total_assets > 0 && (
            <div className="hero-bar-legend">
              <span>Debt is {pct((p.total_liabilities / p.total_assets) * 100, 0)} of assets</span>
              {k?.net_worth.spark && <Sparkline points={k.net_worth.spark} color="var(--hero-spark, #cdd57f)" width={120} height={30} />}
            </div>
          )}
        </div>
        <div className="hero-stats">
          {([
            ["Total Assets", k?.total_assets, false, Wallet],
            ["Total Liabilities", k?.total_liabilities, true, Landmark],
            ["Total Investments", k?.total_investments, false, TrendingUp],
          ] as const).map(([label, kpi, lower, Icon]) => (
            <div className="hero-stat" key={label}>
              <div className="hero-stat-top">
                <Icon size={15} aria-hidden />
                <span>{label}</span>
              </div>
              <Explain block breakdown={label === "Total Assets" ? assetsBd(p) : label === "Total Liabilities" ? liabilitiesBd(p) : investmentsBd(p)}>
                <div className="hero-stat-value num">{loading ? "…" : <CountUp>{inr(kpi?.value)}</CountUp>}</div>
              </Explain>
              {kpi?.comparison ? <TrendIndicator comparison={kpi.comparison} lowerIsBetter={lower} /> : <span className="hero-stat-note">No earlier snapshot</span>}
            </div>
          ))}
        </div>
      </section>

      {/* Monthly flow KPIs */}
      <div className="grid g-4 section">
        <KPICard title="Monthly Income" icon={ArrowDownCircle} tone="teal" accent="teal" value={k?.monthly_income.value} comparison={k?.monthly_income.comparison} spark={k?.monthly_income.spark} loading={loading} note={k?.monthly_income.comparison ? `${mtd} vs last month` : mtd}
          breakdown={flowNow ? listBd("Income this month", flowNow.sources.filter((x) => x.group === "Income").map((x) => ({ label: x.label, amount: x.amount })), k?.monthly_income.value, "Transfers between your own accounts and money back from people are not income.") : null} />
        <KPICard title="Monthly Expenses" icon={ArrowUpCircle} tone="gold" accent="gold" value={k?.monthly_expenses.value} comparison={k?.monthly_expenses.comparison} lowerIsBetter spark={k?.monthly_expenses.spark} loading={loading} note={k?.monthly_expenses.comparison ? `${mtd} ${k.monthly_expenses.compare_label ?? "vs last month"}` : mtd}
          breakdown={msum ? listBd("Spending this month, by category", msum.categories.map((c) => ({ label: c.category, amount: c.amount })), k?.monthly_expenses.value, k?.monthly_expenses.comparison ? `Same days last month: ${inr(k.monthly_expenses.comparison.previous)}` : undefined) : null} />
        <KPICard title="Left this month" icon={PiggyBank} tone="navy" accent="navy" value={s?.left_this_month ?? s?.monthly_savings} loading={loading} note={s?.still_due ? <>After {inr(s.still_due)} of SIPs, EMIs and bills still due · <Link href="/money-flow">see</Link></> : "Income − spends − SIPs, RDs, EMIs, premiums"}
          breakdown={leftBd(plan)} />
        <KPICard title="Savings Rate" icon={Percent} tone="plum" accent="plum" value={s?.savings_rate} valueText={pct(s?.savings_rate)} loading={loading} note={isNum(s?.last_month_savings_rate) ? `Invested + loan principal + kept · last month ${pct(s!.last_month_savings_rate)}` : "Invested + loan principal + kept in the bank"}  breakdown={savedBd((cf.data ?? []).find((r) => r.month === ov.data?.month), true)} />
      </div>

      {/* v29.9: every rupee */}
      <EveryRupeeRow />

      {/* B. Secondary KPIs */}
      <div className="grid g-5 section">
        <MiniKPI icon={CalendarClock} breakdown={sipsBd ? listBd("Monthly SIP commitments", sipsBd.sips.filter((x) => x.status !== "paused").map((x) => ({ label: x.name, amount: x.monthly_equivalent })), s?.sip_commitments, "Paused SIPs are left out.") : null} label="Monthly SIP commitments" value={s?.sip_commitments != null ? inr(s.sip_commitments) : "—"} sub={s?.sip_count ? `${s.sip_count} active SIP${s.sip_count > 1 ? "s" : ""}` : "No active SIPs"} />
        <MiniKPI icon={HandCoins} label="Total receivables" value={inr(s?.receivables)} sub={s?.receivables_overdue ? <span style={{ color: "var(--negative)" }}>{inr(s.receivables_overdue)} over 60 days late</span> : "Owed to you, net of settlements"} />
        <MiniKPI icon={Banknote} breakdown={loansBd ? listBd("Outstanding loans", loansBd.filter((l) => l.status === "active").map((l) => ({ label: l.name, amount: l.outstanding_principal, note: `EMI ${inr(l.emi_amount)} · ${l.interest_rate ?? "—"}%` })), s?.loan_outstanding) : null} label="Outstanding loans" value={inr(s?.loan_outstanding)} sub="Principal outstanding" />
        <MiniKPI
          icon={Landmark}
          label="Retirement savings"
          breakdown={retirement.total > 0 ? listBd("Retirement savings", retirement.parts.map((r) => ({ label: r.label, amount: r.value })), retirement.total) : null}
          value={inr(retirement.total)}
          sub={retirement.total > 0 ? retirement.parts.map((r) => `${r.label} ${inr(r.value)}`).join(" · ") : <Link href="/accounts">Add EPF / PPF / NPS</Link>}
        />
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

      <div className="grid g-2 section">
        <FinancialStory />
        <ChartCard title="Savings Rate" subtitle="Saved ÷ income for each recorded month (months without records are left out)">
          <SavingsRateChart months={cf.data} loading={cf.loading} />
        </ChartCard>
      </div>
      <div className="grid g-main section">
        <WealthTimeline />
        <Achievements compact />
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
