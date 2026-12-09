"use client";
import { PortfolioExplorer } from "@/components/showcase/Showcase";
import { calcBd, listBd } from "@/lib/breakdowns";
import { BadgeIndianRupee, CalendarClock, Coins, Percent, Plus, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import { DonutChart, PortfolioPerformanceChart } from "@/components/charts";
import { DataTable, type Column } from "@/components/DataTable";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { SipTable } from "@/components/SipTable";
import { Insight, joinList } from "@/components/Insight";
import { ChartCard, CurrencyDisplay, EmptyState, PageHeader, SectionTitle, StatusBadge, Tabs } from "@/components/ui";
import { Agenda, DivergingBars, SegmentBar, StatTile } from "@/components/visuals";
import { SERIES } from "@/components/charts";
import { useApi } from "@/lib/api";
import { fmtDate, inr, inrSigned, number, pct, pctSigned, titleCase } from "@/lib/format";
import { ASSET_CLASSES } from "@/lib/resources";
import type { HistoryPoint, HoldingRow, Portfolio, Row, SipScheduleRow, SipSummary } from "@/lib/types";

const CLASS_TABS = [
  { value: "all", label: "All holdings" },
  { value: "stock", label: "Stocks" },
  { value: "etf", label: "ETFs" },
  { value: "mutual_fund", label: "Mutual funds" },
  { value: "other", label: "Gold, bonds & other" },
];

/** Plural, reader-friendly class names ("ETFs", not "Etf"). */
const CLASS_PLURAL: Record<string, string> = { stock: "Stocks", etf: "ETFs", mutual_fund: "Mutual funds", gold: "Gold", bond: "Bonds", other: "Other" };
const classLabel = (c: string) => CLASS_PLURAL[c] ?? ASSET_CLASSES.find((a) => a.value === c)?.label ?? titleCase(c);
const CLASS_COLOR: Record<string, string> = { mutual_fund: SERIES[0], stock: SERIES[1], etf: SERIES[2], gold: SERIES[3], bond: SERIES[4], other: SERIES[5] };

export default function InvestmentsPage() {
  const pf = useApi<Portfolio>("/api/analytics/portfolio");
  const hist = useApi<HistoryPoint[]>("/api/analytics/networth-history");
  const sips = useApi<SipSummary>("/api/analytics/sips");
  const holdingsRaw = useApi<Row[]>("/api/holdings");
  const sipRows = useApi<SipScheduleRow[]>("/api/sips/schedule");
  // Realised gains come from the Tax centre's capital-gains calculation (one source).
  const taxCg = useApi<{ tax_year: string; capital_gains: { rows: { id: number; name: string; gain: number; treatment: string }[] } }>("/api/tax").data;
  const realised = taxCg ? { year: taxCg.tax_year, rows: taxCg.capital_gains.rows, total: taxCg.capital_gains.rows.reduce((a, r) => a + r.gain, 0) } : null;
  const hEd = useResourceEditor("holdings");
  const sEd = useResourceEditor("sips");
  const [tab, setTab] = useState("all");
  const t = pf.data?.totals;

  const rows = useMemo(() => {
    const list = pf.data?.holdings ?? [];
    if (tab === "all") return list;
    if (tab === "other") return list.filter((h) => !["stock", "etf", "mutual_fund"].includes(h.asset_class));
    return list.filter((h) => h.asset_class === tab);
  }, [pf.data, tab]);

  const raw = (id: number) => (holdingsRaw.data ?? []).find((h) => h.id === id);
  const tabTotals = useMemo(() => {
    const inv = rows.reduce((s, r) => s + r.invested, 0);
    const cur = rows.reduce((s, r) => s + r.current_value, 0);
    return { inv, cur, gain: cur - inv, ret: inv > 0 ? ((cur - inv) / inv) * 100 : null };
  }, [rows]);

  /** The story: overall return, which class drove it, best and weakest holding. */
  const story = useMemo(() => {
    const tot = pf.data?.totals;
    const hs = pf.data?.holdings ?? [];
    if (!tot || !tot.count) return null;
    const up = tot.gain >= 0;
    const classes = [...(pf.data?.by_class ?? [])].sort((a, b) => (up ? b.gain - a.gain : a.gain - b.gain));
    const driver = classes[0];
    const driverShare = driver && Math.abs(tot.gain) > 0.5 ? (driver.gain / tot.gain) * 100 : null;
    const priced = hs.filter((h) => h.return_pct != null && !h.valued_at_cost);
    const best = [...priced].sort((a, b) => (b.return_pct ?? 0) - (a.return_pct ?? 0))[0];
    const worst = [...priced].sort((a, b) => (a.return_pct ?? 0) - (b.return_pct ?? 0))[0];
    const losers = priced.filter((h) => h.gain < -0.5);
    const top = [...hs].sort((a, b) => (b.weight_pct ?? 0) - (a.weight_pct ?? 0))[0];
    return { tot, up, driver, driverShare, best, worst, losers, top };
  }, [pf.data]);

  const movers = useMemo(
    () =>
      [...(pf.data?.holdings ?? [])]
        .sort((a, b) => Math.abs(b.gain) - Math.abs(a.gain))
        .slice(0, 8)
        .sort((a, b) => b.gain - a.gain),
    [pf.data],
  );

  const cols: Column<HoldingRow>[] = [
    {
      key: "name",
      header: "Holding",
      render: (h) => (
        <div>
          <div className="cell-main">{h.name}</div>
          <div className="cell-sub">{[h.symbol, h.sub_category, h.broker_or_amc].filter(Boolean).join(" · ") || titleCase(h.asset_class)}</div>
        </div>
      ),
    },
    { key: "asset_class", header: "Class", render: (h) => <StatusBadge label={ASSET_CLASSES.find((a) => a.value === h.asset_class)?.label ?? titleCase(h.asset_class)} tone="navy" /> },
    { key: "units", header: "Units", align: "right", render: (h) => number(h.units) },
    { key: "current_price", header: "Price / NAV", align: "right", render: (h) =>
        h.current_price == null ? "—" : h.currency && h.currency !== "INR" ? (
          <div>
            {h.currency === "USD" ? "$" : `${h.currency} `}
            {h.current_price.toFixed(2)}
            <div className="cell-sub">@ ₹{h.fx_rate}</div>
          </div>
        ) : (
          inr(h.current_price, { decimals: true })
        ) },
    { key: "invested", header: "Invested", align: "right", render: (h) => inr(h.invested) },
    {
      key: "current_value",
      header: "Current value",
      align: "right",
      render: (h) => (
        <div>
          {inr(h.current_value)}
          {h.valued_at_cost && <div className="cell-sub" style={{ color: "var(--warning)" }}>at cost</div>}
        </div>
      ),
    },
    { key: "gain", header: "Gain / loss", align: "right", render: (h) => <CurrencyDisplay value={h.gain} signed colored /> },
    { key: "return_pct", header: "Return", align: "right", render: (h) => <span className={h.return_pct == null ? "muted" : h.return_pct >= 0 ? "pos" : "neg"}>{pctSigned(h.return_pct)}</span> },
    { key: "weight_pct", header: "Weight", align: "right", render: (h) => pct(h.weight_pct) },
    { key: "price_as_of", header: "As of", render: (h) => <span className="nowrap muted">{fmtDate(h.price_as_of, true)}</span> },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (h) => {
        const r = raw(h.id);
        return r ? <RowActions onEdit={() => hEd.edit(r)} onDelete={() => hEd.remove(r)} /> : null;
      },
    },
  ];

  return (
    <>
      <PageHeader
        title="Investments"
        description="Stocks, ETFs and mutual funds kept separate. Return % = gain ÷ invested; holdings without a price are valued at cost and flagged."
        actions={
          <>
            <button className="btn" onClick={() => sEd.create()}>
              <Plus size={15} /> Add SIP
            </button>
            <button className="btn primary" onClick={() => hEd.create()}>
              <Plus size={15} /> Add holding
            </button>
          </>
        }
      />
      <Insight
        loading={pf.loading && !pf.data}
        tone={story?.up === false ? "neg" : "teal"}
        icon={story?.up === false ? TrendingDown : TrendingUp}
        headline={
          story ? (
            <>
              Your portfolio is <b className={story.up ? "pos" : "neg"}>{story.up ? "up" : "down"} {pct(Math.abs(story.tot.return_pct ?? 0))}</b> ({inrSigned(story.tot.gain)}) on what you put in
              {story.driver && story.driverShare != null && story.driverShare >= 40 && pf.data!.by_class.length > 1 ? (
                <>, and <b>{classLabel(story.driver.asset_class).toLowerCase()}</b> drove {story.driverShare >= 99.5 ? "all" : `${pct(Math.min(story.driverShare, 100), 0)}`} of {story.up ? "that gain" : "the fall"}.</>
              ) : (
                "."
              )}
              {story.losers.length > 0 && story.up && <> {joinList(story.losers.slice(0, 2).map((h) => h.name))} {story.losers.length === 1 ? "is" : "are"} still below cost.</>}
            </>
          ) : null
        }
        facts={[
          story?.best && { label: "Best performer", value: `${story.best.name} ${pctSigned(story.best.return_pct)}`, tone: (story.best.return_pct ?? 0) >= 0 ? "pos" : "neg" },
          story?.worst && story.worst.id !== story.best?.id && { label: "Weakest", value: `${story.worst.name} ${pctSigned(story.worst.return_pct)}`, tone: (story.worst.return_pct ?? 0) >= 0 ? undefined : "neg" },
          story?.top && { label: "Largest holding", value: `${story.top.name} · ${pct(story.top.weight_pct, 0)}` },
          !!sips.data?.monthly_total && { label: "Adding every month", value: inr(sips.data.monthly_total) },
        ]}
      />
      <div className="grid g-6 kpi-6">
        <StatTile breakdown={listBd("Current value, by type", (pf.data?.by_class ?? []).map((c) => ({ label: classLabel(c.asset_class), amount: c.current_value, note: `${c.count} holding(s)` })), t?.current_value, "Insurance cover is never counted. ULIPs show only their fund value on Insurance.")} icon={Wallet} tone="ink" label="Current value" value={inr(t?.current_value)} sub={t?.count ? `${t.count} holdings` : "No holdings yet"} />
        <StatTile breakdown={listBd("Invested, by type", (pf.data?.by_class ?? []).map((c) => ({ label: classLabel(c.asset_class), amount: c.invested })), t?.invested)} icon={Coins} tone="slate" label="You invested" value={inr(t?.invested)} sub="Total cost of current holdings" />
        <StatTile breakdown={t ? calcBd("Gain / loss", [{ label: "Current value", value: t.current_value, op: "" }, { label: "You invested", value: t.invested, op: "−" }, ...(pf.data?.by_class ?? []).map((c) => ({ label: classLabel(c.asset_class), value: c.gain, op: "" as const, tone: c.gain >= 0 ? ("pos" as const) : ("neg" as const), note: "gain" }))], { label: "Gain / loss", value: t.gain }, { formula: "Current value − invested" }) : null}
          icon={(t?.gain ?? 0) >= 0 ? TrendingUp : TrendingDown}
          tone={(t?.gain ?? 0) >= 0 ? "teal" : "neg"}
          label="Gain / loss so far"
          value={<CurrencyDisplay value={t?.gain} signed colored />}
          sub="Not booked until you sell"
        />
        <StatTile breakdown={t ? calcBd("Return", [{ label: "Gain / loss", value: t.gain, op: "" }, { label: "You invested", value: t.invested, op: "÷" }, ...(pf.data?.by_class ?? []).map((c) => ({ label: classLabel(c.asset_class), value: c.return_pct ?? 0, pct: true, op: "" as const, tone: (c.return_pct ?? 0) >= 0 ? ("pos" as const) : ("neg" as const) }))], { label: "Return", value: t.return_pct ?? 0, pct: true }, { noBars: true, foot: "Simple return, not yearly (XIRR)." }) : null}
          icon={Percent}
          tone={t?.return_pct == null || t.return_pct >= 0 ? "olive" : "neg"}
          label="Return"
          value={<span className={t?.return_pct == null ? "" : t.return_pct >= 0 ? "pos" : "neg"}>{pctSigned(t?.return_pct)}</span>}
          sub="Gain ÷ amount invested"
        />
        <StatTile breakdown={listBd("Monthly SIPs", (sips.data?.sips ?? []).filter((x) => x.status !== "paused" && x.status !== "stopped").map((x) => ({ label: x.name, amount: x.monthly_equivalent, note: `day ${x.day_of_month}` })), sips.data?.monthly_total, sips.data?.paused_count ? `${sips.data.paused_count} paused SIP(s) not counted.` : undefined)}
          icon={CalendarClock}
          tone="ochre"
          label="Monthly SIPs"
          value={inr(sips.data?.monthly_total)}
          sub={`${sips.data?.count ?? 0} running${sips.data?.paused_count ? ` · ${sips.data.paused_count} paused` : ""}`}
        />
        <StatTile
          breakdown={realised ? listBd(`Realised gains, tax year ${realised.year}`, realised.rows.map((r) => ({ label: r.name, amount: r.gain, note: r.treatment })), realised.total) : null}
          icon={BadgeIndianRupee}
          tone={realised && realised.total < 0 ? "neg" : "teal"}
          label="Realised gain"
          value={realised ? <span className={realised.total >= 0 ? "pos" : "neg"}>{inr(realised.total)}</span> : "—"}
          sub={realised ? `Tax year ${realised.year} · ${realised.rows.length} sale${realised.rows.length === 1 ? "" : "s"}` : "From capital gains you record"}
        />
      </div>
      {!!t?.valued_at_cost_count && (
        <p className="muted small" style={{ margin: "10px 2px 0" }}>
          {t.valued_at_cost_count} holding{t.valued_at_cost_count > 1 ? "s have" : " has"} no current price and {t.valued_at_cost_count > 1 ? "are" : "is"} counted at cost, so the return may be understated.
        </p>
      )}

      <div className="grid g-main section">
        <ChartCard title="Portfolio Performance" subtitle="What you invested (dashed) against what it is worth now">
          <PortfolioPerformanceChart history={hist.data} byClass={pf.data?.by_class} loading={pf.loading} />
        </ChartCard>
        <ChartCard title="Where your money sits" subtitle="Current value by asset class">
          <DonutChart
            loading={pf.loading}
            data={(pf.data?.by_class ?? []).map((c) => ({ key: c.asset_class, label: classLabel(c.asset_class), value: c.current_value }))}
            colorFor={(key) => CLASS_COLOR[key] ?? SERIES[5]}
            centerLabel="Portfolio"
            emptyTitle="No holdings yet"
          />
        </ChartCard>
      </div>

      <div className="section">
        <PortfolioExplorer holdings={pf.data?.holdings} />
      </div>
      {movers.length > 0 && (
        <div className="grid g-main section">
          <ChartCard title="What moved your portfolio" subtitle="Gain or loss in rupees, biggest movers first" footer={<>Bars to the right made money; bars to the left are below what you paid.</>}>
            <DivergingBars
              posLabel="Gain"
              negLabel="Loss"
              zeroLabel="Flat"
              rows={movers.map((h) => ({ key: h.id, label: h.name, sub: `${classLabel(h.asset_class)} · ${pctSigned(h.return_pct)}`, value: h.gain }))}
            />
          </ChartCard>
          <ChartCard title="Return by asset class" subtitle="Gain as a share of what you invested in each class">
            <div className="stat-list">
              {(pf.data?.by_class ?? []).map((c) => (
                <div key={c.asset_class} style={{ padding: "8px 0", borderBottom: "1px solid var(--border)" }}>
                  <div className="flex" style={{ justifyContent: "space-between", gap: 10 }}>
                    <span><span className="legend-dot" style={{ background: CLASS_COLOR[c.asset_class] ?? SERIES[5] }} /> {classLabel(c.asset_class)}<span className="muted small"> · {c.count}</span></span>
                    <strong className={`num ${c.return_pct == null ? "" : c.return_pct >= 0 ? "pos" : "neg"}`}>{pctSigned(c.return_pct)}</strong>
                  </div>
                  <div className="muted small">{inr(c.invested)} → {inr(c.current_value)}</div>
                </div>
              ))}
            </div>
            {pf.data && pf.data.totals.gain > 0 && (
              <div className="mt-2">
                <div className="small muted" style={{ marginBottom: 6 }}>Share of total gain</div>
                <SegmentBar parts={pf.data.by_class.filter((c) => c.gain > 0).map((c) => ({ label: classLabel(c.asset_class), value: c.gain, color: CLASS_COLOR[c.asset_class] ?? SERIES[5] }))} />
              </div>
            )}
          </ChartCard>
        </div>
      )}

      <section className="card section">
        <div style={{ padding: "6px 16px 0" }}>
          <Tabs tabs={CLASS_TABS} value={tab} onChange={setTab} />
        </div>
        {rows.length > 0 && (
          <div className="flex wrap" style={{ padding: "0 16px 12px", gap: 20, fontSize: 13 }}>
            <span className="muted">Invested <strong className="num" style={{ color: "var(--navy)" }}>{inr(tabTotals.inv)}</strong></span>
            <span className="muted">Value <strong className="num" style={{ color: "var(--navy)" }}>{inr(tabTotals.cur)}</strong></span>
            <span className="muted">Gain <CurrencyDisplay value={tabTotals.gain} signed colored /></span>
            <span className="muted">Return <strong className={tabTotals.ret == null ? "" : tabTotals.ret >= 0 ? "pos" : "neg"}>{pctSigned(tabTotals.ret)}</strong></span>
          </div>
        )}
        <DataTable
          columns={cols}
          rows={rows}
          loading={pf.loading}
          initialSort={{ key: "current_value", dir: "desc" }}
          empty={<EmptyState icon={TrendingUp} title="No holdings in this view" description="Add holdings with units and current price (or a statement value)." action={<button className="btn sm primary" onClick={() => hEd.create()}>Add holding</button>} />}
        />
      </section>

      <SectionTitle title="Systematic investment plans" />
      <section className="card">
        <SipTable rows={sipRows.data} loading={sipRows.loading} onEdit={(r) => sEd.edit(r)} onDelete={(r) => sEd.remove(r)} />
      </section>
      <div className="grid g-main section">
        <ChartCard title="SIP Allocation" subtitle="Monthly-equivalent amounts of running SIPs (paused ones left out)">
          <DonutChart
            loading={sips.loading}
            data={(sips.data?.sips ?? []).filter((s) => s.status !== "paused").map((s) => ({ key: String(s.id), label: s.name, value: s.monthly_equivalent }))}
            centerLabel="Per month"
            emptyTitle="No active SIPs"
          />
        </ChartCard>
        <ChartCard title="Next SIP debits" subtitle="Keep this much in the bank on these dates">
          <Agenda
            items={(sipRows.data ?? [])
              .filter((r) => r.next_due && r.status !== "paused" && r.status !== "stopped")
              .sort((a, b) => String(a.next_due).localeCompare(String(b.next_due)))
              .slice(0, 6)
              .map((r) => ({ key: String(r.id), date: String(r.next_due), title: r.name, sub: `${classLabel(r.asset_class)} · day ${r.day_of_month}${r.confirmed ? "" : " · unconfirmed"}`, amount: r.amount }))}
            empty={<EmptyState title="No SIP debits coming up" compact />}
          />
        </ChartCard>
      </div>
      {hEd.element}
      {sEd.element}
    </>
  );
}
