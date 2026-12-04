"use client";
import Link from "next/link";
import { useMemo } from "react";
import { HBarChart, SERIES } from "@/components/charts";
import { DataTable } from "@/components/DataTable";
import { Alert, ChartCard, CurrencyDisplay, EmptyState, MiniKPI, PageHeader } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtDate, inr, parseISO, pct, pctSigned, titleCase } from "@/lib/format";
import type { HoldingRow, Portfolio } from "@/lib/types";

export default function PortfolioReviewPage() {
  const { data, loading } = useApi<Portfolio>("/api/analytics/portfolio");
  const hs = data?.holdings ?? [];
  const review = useMemo(() => {
    const withRet = hs.filter((h) => h.return_pct != null && !h.valued_at_cost);
    const sorted = [...withRet].sort((a, b) => (b.return_pct ?? 0) - (a.return_pct ?? 0));
    const now = Date.now();
    const stale = hs.filter((h) => !h.valued_at_cost && (!h.price_as_of || now - parseISO(h.price_as_of).getTime() > 30 * 86400000));
    const concentrated = hs.filter((h) => (h.weight_pct ?? 0) >= 20);
    const top5 = [...hs].sort((a, b) => b.current_value - a.current_value).slice(0, 5).reduce((s, h) => s + (h.weight_pct ?? 0), 0);
    const losers = withRet.filter((h) => h.gain < 0);
    return { gainers: sorted.slice(0, 5), laggards: sorted.slice(-5).reverse().filter((h) => !sorted.slice(0, 5).includes(h) || sorted.length <= 5), stale, concentrated, top5, losers, atCost: hs.filter((h) => h.valued_at_cost) };
  }, [hs]);

  const mini = (rows: HoldingRow[]) => (
    <DataTable
      rows={rows}
      dense
      pageSize={5}
      empty={<EmptyState title="Not enough priced holdings" compact />}
      columns={[
        { key: "name", header: "Holding", render: (h) => <div><div className="cell-main">{h.name}</div><div className="cell-sub">{titleCase(h.asset_class)}</div></div> },
        { key: "gain", header: "Gain / loss", align: "right", render: (h) => <CurrencyDisplay value={h.gain} signed colored /> },
        { key: "return_pct", header: "Return", align: "right", render: (h) => <span className={(h.return_pct ?? 0) >= 0 ? "pos" : "neg"}>{pctSigned(h.return_pct)}</span> },
      ]}
    />
  );

  return (
    <>
      <PageHeader title="Portfolio Review" description="A periodic health check of your holdings: performance, concentration and how current your prices are. Unrealised gain/loss only; no historical performance is inferred." />
      <div className="grid g-4">
        <MiniKPI label="Holdings" value={String(hs.length)} sub={`${review.losers.length} below cost`} />
        <MiniKPI label="Top 5 concentration" value={pct(review.top5)} sub="Share of portfolio in largest 5" />
        <MiniKPI label="Single holdings ≥ 20%" value={String(review.concentrated.length)} />
        <MiniKPI label="Prices older than 30 days" value={String(review.stale.length)} sub={`${review.atCost.length} valued at cost`} />
      </div>
      {(review.concentrated.length > 0 || review.stale.length > 0 || review.atCost.length > 0) && (
        <div className="section" style={{ display: "grid", gap: 10 }}>
          {review.concentrated.length > 0 && <Alert tone="warning">Concentration: {review.concentrated.map((h) => `${h.name} (${pct(h.weight_pct, 0)})`).join(", ")} each make up 20% or more of the portfolio.</Alert>}
          {review.stale.length > 0 && <Alert tone="info">Update prices for: {review.stale.slice(0, 6).map((h) => h.name).join(", ")}{review.stale.length > 6 ? "…" : ""}. <Link href="/investments">Go to Investments</Link></Alert>}
          {review.atCost.length > 0 && <Alert tone="warning">{review.atCost.length} holding(s) have no current price or value and are shown at cost, so their return is unknown.</Alert>}
        </div>
      )}
      {!loading && !hs.length && <div className="card section"><EmptyState title="No holdings to review" description="Add holdings on the Investments page." action={<Link className="btn sm primary" href="/investments">Add holdings</Link>} /></div>}
      {hs.length > 0 && (
        <>
          <div className="grid g-2 section">
            <ChartCard title="Top performers" subtitle="By return %">{mini(review.gainers)}</ChartCard>
            <ChartCard title="Laggards" subtitle="Lowest return %">{mini(review.laggards)}</ChartCard>
          </div>
          <div className="grid g-2 section">
            <ChartCard title="Weight by holding" subtitle="Share of current portfolio value">
              <HBarChart data={hs.map((h) => ({ label: h.name, value: h.current_value }))} color={SERIES[0]} name="Current value" />
            </ChartCard>
            <ChartCard title="Price freshness" subtitle="When each holding was last valued">
              <DataTable
                rows={hs}
                dense
                pageSize={10}
                initialSort={{ key: "price_as_of", dir: "asc" }}
                columns={[
                  { key: "name", header: "Holding", render: (h) => <span className="cell-main">{h.name}</span> },
                  { key: "price_as_of", header: "Valued on", render: (h) => (h.valued_at_cost ? <span className="badge warning">At cost</span> : fmtDate(h.price_as_of)) },
                  { key: "current_value", header: "Value", align: "right", render: (h) => inr(h.current_value) },
                ]}
              />
            </ChartCard>
          </div>
        </>
      )}
    </>
  );
}
