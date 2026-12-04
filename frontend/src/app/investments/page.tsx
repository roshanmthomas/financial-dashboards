"use client";
import { Plus, TrendingUp } from "lucide-react";
import { useMemo, useState } from "react";
import { DonutChart, PortfolioPerformanceChart } from "@/components/charts";
import { DataTable, type Column } from "@/components/DataTable";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { ChartCard, CurrencyDisplay, EmptyState, MiniKPI, PageHeader, SectionTitle, StatusBadge, Tabs } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtDate, inr, number, pct, pctSigned, titleCase } from "@/lib/format";
import type { HistoryPoint, HoldingRow, Portfolio, Row, SipSummary } from "@/lib/types";

const CLASS_TABS = [
  { value: "all", label: "All holdings" },
  { value: "stock", label: "Stocks" },
  { value: "etf", label: "ETFs" },
  { value: "mutual_fund", label: "Mutual funds" },
  { value: "other", label: "Gold, bonds & other" },
];

export default function InvestmentsPage() {
  const pf = useApi<Portfolio>("/api/analytics/portfolio");
  const hist = useApi<HistoryPoint[]>("/api/analytics/networth-history");
  const sips = useApi<SipSummary>("/api/analytics/sips");
  const holdingsRaw = useApi<Row[]>("/api/holdings");
  const sipRows = useApi<Row[]>("/api/sips");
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
    { key: "asset_class", header: "Class", render: (h) => <StatusBadge label={titleCase(h.asset_class)} tone="navy" /> },
    { key: "units", header: "Units", align: "right", render: (h) => number(h.units) },
    { key: "current_price", header: "Price / NAV", align: "right", render: (h) => (h.current_price != null ? inr(h.current_price, { decimals: true }) : "—") },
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
      <div className="grid g-5">
        <MiniKPI label="Invested amount" value={inr(t?.invested)} />
        <MiniKPI label="Current value" value={inr(t?.current_value)} />
        <MiniKPI label="Unrealised gain / loss" value={<CurrencyDisplay value={t?.gain} signed colored />} />
        <MiniKPI label="Return" value={<span className={t?.return_pct == null ? "" : t.return_pct >= 0 ? "pos" : "neg"}>{pctSigned(t?.return_pct)}</span>} sub="On invested amount" />
        <MiniKPI label="Monthly SIPs" value={inr(sips.data?.monthly_total)} sub={`${sips.data?.count ?? 0} active`} />
      </div>

      <div className="grid g-main section">
        <ChartCard title="Portfolio Performance" subtitle="Invested vs market value">
          <PortfolioPerformanceChart history={hist.data} byClass={pf.data?.by_class} loading={pf.loading} />
        </ChartCard>
        <ChartCard title="Asset Allocation" subtitle="Holdings by asset class (current value)">
          <DonutChart
            loading={pf.loading}
            data={(pf.data?.by_class ?? []).map((c) => ({ key: c.asset_class, label: titleCase(c.asset_class), value: c.current_value }))}
            centerLabel="Portfolio"
            emptyTitle="No holdings yet"
          />
        </ChartCard>
      </div>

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
      <div className="grid g-main">
        <section className="card">
          <DataTable
            rows={sipRows.data}
            loading={sipRows.loading}
            empty={<EmptyState title="No SIPs recorded" description="Add SIPs to track commitments and see them in Upcoming Obligations." compact />}
            columns={[
              { key: "name", header: "Scheme", render: (s) => <div><div className="cell-main">{String(s.name)}</div><div className="cell-sub">{titleCase(String(s.asset_class))}</div></div> },
              { key: "amount", header: "Instalment", align: "right", render: (s) => inr(Number(s.amount)) },
              { key: "frequency", header: "Frequency", render: (s) => titleCase(String(s.frequency)) },
              { key: "day_of_month", header: "Day", align: "right" },
              { key: "active", header: "Status", render: (s) => (s.active ? <StatusBadge status="active" /> : <StatusBadge label="Paused" tone="" />) },
              { key: "confirmed", header: "Schedule", render: (s) => (s.confirmed ? <StatusBadge label="Confirmed" tone="info" /> : <StatusBadge label="Unconfirmed" tone="warning" />) },
              { key: "actions", header: "", align: "right", render: (s) => <RowActions onEdit={() => sEd.edit(s)} onDelete={() => sEd.remove(s)} /> },
            ]}
          />
        </section>
        <ChartCard title="SIP Allocation" subtitle="Monthly-equivalent SIP amounts">
          <DonutChart
            loading={sips.loading}
            data={(sips.data?.sips ?? []).map((s) => ({ key: String(s.id), label: s.name, value: s.monthly_equivalent }))}
            centerLabel="Per month"
            emptyTitle="No active SIPs"
          />
        </ChartCard>
      </div>
      {hEd.element}
      {sEd.element}
    </>
  );
}
