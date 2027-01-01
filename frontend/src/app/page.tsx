"use client";
import { Achievements, WealthTimeline } from "@/components/showcase/Showcase";
import { CountUp } from "@/lib/motion";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Banknote, Camera, ChevronRight, HandCoins, Landmark, LifeBuoy, Plus, TrendingUp, Wallet } from "lucide-react";
import { useState } from "react";
import { CashFlowChart, DonutChart, NetWorthChart, PortfolioPerformanceChart, SavingsRateChart, StackedBarChart } from "@/components/charts";
import { ObligationList } from "@/components/domain";
import { openQuickAdd } from "@/components/AppShell";
import { ConfirmationDialog } from "@/components/forms";
import { DataTable } from "@/components/DataTable";
import { toast } from "@/components/Toast";
import { Insight } from "@/components/Insight";
import { toPay, type MonthData } from "@/components/MonthStatement";
import { KeepReady } from "@/components/Autopay";
import { SafeToSpendCard } from "@/components/SafeToSpend";
import { ChartCard, CurrencyDisplay, EmptyState, ErrorState, MiniKPI, More, PageHeader, Sparkline, Tabs, TrendIndicator, useTab } from "@/components/ui";
import { mutate, useApi } from "@/lib/api";
import { useGlobalMonth } from "@/lib/month";
import { fmtDate, fmtMonth, inr, monthKey, pct, todayISO } from "@/lib/format";
import type { CashflowMonth, HistoryPoint, LoanRow, Obligation, Overview, Portfolio } from "@/lib/types";
import { Explain } from "@/components/Explain";
import { assetsBd, investmentsBd, liabilitiesBd, listBd, netWorthBd } from "@/lib/breakdowns";

export default function OverviewPage() {
  // v29.28: Home is today's position only. One month lives in My Month, history in the Trends tab.
  const [tab, setTab] = useTab(["today", "trends"] as const);
  const ov = useApi<Overview>("/api/analytics/overview");
  const hist = useApi<HistoryPoint[]>("/api/analytics/networth-history");
  const pf = useApi<Portfolio>("/api/analytics/portfolio");
  const obs = useApi<Obligation[]>("/api/obligations/upcoming?days=45");
  const [snap, setSnap] = useState(false);
  // v29.18: data behind the hover breakdowns
  const loansBd = useApi<LoanRow[]>("/api/analytics/loans").data;

  const k = ov.data?.kpis;
  const s = ov.data?.secondary;
  const p = ov.data?.position;
  const loading = ov.loading;
  const prevNote = ov.data?.previous_snapshot_date ? `vs ${fmtDate(ov.data.previous_snapshot_date, true)} snapshot` : "No earlier snapshot to compare";

  const upcoming = (obs.data ?? []).filter((o) => o.status !== "paid");

  const retirementParts = (p?.allocation ?? []).filter((a) => ["epf", "ppf", "nps"].includes(a.key) && a.value > 0);
  const retirement = { parts: retirementParts, total: retirementParts.reduce((t, a) => t + a.value, 0) };

  /** The story: how net worth moved, how much of income was kept, what dominates and what is due. */
  const overdue = upcoming.filter((o) => o.status === "overdue");
  const biggest = [...(p?.allocation ?? [])].sort((a, b) => b.value - a.value)[0];
  const nwChange = k?.net_worth.comparison;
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
      .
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
        title="Where you stand today"
        description={ov.data ? <>As of {fmtDate(ov.data.as_of)}. For income and spending, open <Link href="/month">My Month</Link>.</> : "Loading your position…"}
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
      <Tabs tabs={[{ value: "today", label: "Today" }, { value: "trends", label: "Month by month" }]} value={tab} onChange={setTab} />
      {tab === "trends" ? <Trends hist={hist.data} histLoading={hist.loading} pf={pf.data} /> : <>
      <Insight
        loading={loading && !ov.data}
        headline={headline}
        tone={overdue.length ? "warn" : nwChange && nwChange.change < 0 ? "neg" : "teal"}
        facts={[
          biggest && p && p.tracked_assets > 0 && { label: "Biggest asset", value: `${biggest.label} · ${pct((biggest.value / p.tracked_assets) * 100, 0)}` },
          p && p.total_assets > 0 && { label: "Debt vs assets", value: pct((p.total_liabilities / p.total_assets) * 100, 0), tone: p.total_liabilities / p.total_assets > 0.5 ? "warn" : undefined },
        ]}
      />

      {/* v29.29: first what is really free, then the whole position. */}
      <div className="grid free-grid"><SafeToSpendCard /><KeepReady /></div>

      {/* A. Hero: net worth with assets, liabilities and investments */}
      <section className="hero section">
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

      <ThisMonthStrip />

      <div className="grid g-main section">
        <ChartCard title="What you own" subtitle="Everything tracked, by type. Insurance cover is not counted.">
          <DonutChart
            loading={loading}
            data={(p?.allocation ?? []).map((a) => ({ key: a.key, label: a.label, value: a.value }))}
            centerLabel="Total tracked"
            emptyTitle="No assets recorded"
            emptyDescription="Add accounts, holdings or ULIP fund values to see your allocation."
          />
        </ChartCard>
        <ChartCard title="Coming up" subtitle="Bills in the next 45 days" action={<Link href="/obligations" className="small">View all</Link>}>
          <ObligationList items={upcoming} loading={obs.loading} limit={5} />
        </ChartCard>
      </div>

      <div className="grid g-4 section">
        <MiniKPI icon={HandCoins} label="People owe you" value={inr(s?.receivables)} sub={s?.receivables_overdue ? <span style={{ color: "var(--negative)" }}>{inr(s.receivables_overdue)} over 60 days late</span> : "After settlements"} />
        <MiniKPI icon={Banknote} breakdown={loansBd ? listBd("Outstanding loans", loansBd.filter((l) => l.status === "active").map((l) => ({ label: l.name, amount: l.outstanding_principal, note: `EMI ${inr(l.emi_amount)} · ${l.interest_rate ?? "—"}%` })), s?.loan_outstanding) : null} label="Loans left to pay" value={inr(s?.loan_outstanding)} sub="Principal outstanding" />
        <MiniKPI
          icon={Landmark}
          label="Retirement savings"
          breakdown={retirement.total > 0 ? listBd("Retirement savings", retirement.parts.map((r) => ({ label: r.label, amount: r.value })), retirement.total) : null}
          value={inr(retirement.total)}
          sub={retirement.total > 0 ? retirement.parts.map((r) => r.label).join(", ") : <Link href="/accounts">Add EPF / PPF / NPS</Link>}
        />
        <MiniKPI icon={LifeBuoy} label="Emergency fund" value={s?.emergency_fund != null ? inr(s.emergency_fund) : "Not set"} sub={s?.emergency_fund != null ? "Flagged accounts" : <Link href="/accounts">Flag an account</Link>} />
      </div>

      </>}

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

/** The running month in one line, always the current one; the full story is My Month. */
function ThisMonthStrip() {
  const d = useApi<MonthData>(`/api/money/month?month=${monthKey()}`).data;
  const [, setMonth] = useGlobalMonth();
  if (!d) return <div className="skeleton section" style={{ height: 92 }} />;
  return (
    <Link href="/month" className="card month-strip section" onClick={() => setMonth(monthKey())}>
      <span className="ms-title"><b>{fmtMonth(d.month, true)} so far</b><small>Open My Month</small></span>
      <span><small>Money in</small><b className="num">{inr(d.income)}</b></span>
      <span><small>Spent</small><b className="num">{inr(d.spent)}</b></span>
      <span><small>Still to pay</small><b className="num">{inr(toPay(d.pay))}</b></span>
      <span><small>{d.left < 0 ? "Short by" : "Should be left"}</small><b className={`num ${d.left < 0 ? "neg" : "pos"}`}>{inr(Math.abs(d.left))}</b></span>
      <ChevronRight size={20} aria-hidden />
    </Link>
  );
}

/** Everything that runs across months sits here, so no single-month figure is mixed in. */
function Trends({ hist, histLoading, pf }: { hist?: HistoryPoint[]; histLoading: boolean; pf?: Portfolio }) {
  const router = useRouter();
  const [, setMonth] = useGlobalMonth();
  const cf = useApi<CashflowMonth[]>("/api/analytics/cashflow?months=12");
  const contrib = useApi<{ series: string[]; rows: Record<string, string | number>[] }>("/api/analytics/investment-contributions?months=12");
  const active = (cf.data ?? []).filter((r) => r.txn_count > 0);
  const open = (m: string) => { setMonth(m); router.push("/month"); };
  return (
    <>
      <ChartCard title="Net worth" subtitle="What you own, what you owe and the difference, from your month-end snapshots">
        <NetWorthChart history={hist} loading={histLoading} />
      </ChartCard>
      <div className="section">
        <ChartCard title="Income, spending and savings" subtitle="Last 12 months. Transfers between your own accounts are left out.">
          <CashFlowChart months={cf.data} loading={cf.loading} />
        </ChartCard>
      </div>
      <section className="card section">
        <div className="card-head" style={{ paddingBottom: 12 }}><div><h3>Every month in numbers</h3><p>Open a month to see where its money went</p></div></div>
        <DataTable
          rows={active.map((r) => ({ ...r, id: undefined as unknown as number }))}
          rowKey={(r) => r.month}
          initialSort={{ key: "month", dir: "desc" }}
          empty={<EmptyState title="No months with transactions yet" compact />}
          columns={[
            { key: "month", header: "Month", render: (r) => <button type="button" className="link-btn" onClick={() => open(r.month)}>{fmtMonth(r.month, true)}</button> },
            { key: "income", header: "Income", align: "right", render: (r) => inr(r.income) },
            { key: "expenses", header: "Spent", align: "right", render: (r) => inr(r.expenses) },
            { key: "investment", header: "Invested", align: "right", render: (r) => inr(r.investment) },
            { key: "loan_payment", header: "EMIs", align: "right", render: (r) => inr(r.loan_payment) },
            { key: "savings", header: "Saved", align: "right", render: (r) => <CurrencyDisplay value={r.savings} colored /> },
            { key: "savings_rate", header: "Saved %", align: "right", render: (r) => pct(r.savings_rate, 0) },
          ]}
        />
      </section>
      <More title="Savings rate and investing" hint="Share of income saved, what you invested each month, and portfolio value">
        <div className="grid g-2">
          <ChartCard title="Savings rate" subtitle="Saved ÷ income, for months with records"><SavingsRateChart months={cf.data} loading={cf.loading} /></ChartCard>
          <ChartCard title="Invested each month" subtitle="By category; amounts deducted from salary are left out">
            <StackedBarChart rows={contrib.data?.rows ?? []} series={contrib.data?.series ?? []} loading={contrib.loading} emptyTitle="No investment contributions recorded" />
          </ChartCard>
        </div>
        <div className="section"><ChartCard title="Portfolio value" subtitle="Invested amount against market value"><PortfolioPerformanceChart history={hist} byClass={pf?.by_class} loading={!pf} /></ChartCard></div>
      </More>
      <More title="Milestones" hint="Your wealth timeline and achievements">
        <div className="grid g-main"><WealthTimeline /><Achievements compact /></div>
      </More>
    </>
  );
}
