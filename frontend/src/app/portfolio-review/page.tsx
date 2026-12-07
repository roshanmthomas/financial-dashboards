"use client";
import Link from "next/link";
import { AlertTriangle, Clock, Layers, Target } from "lucide-react";
import { Insight, joinList, plural } from "@/components/Insight";
import { DivergingBars, RankBars, StatTile } from "@/components/visuals";
import { useMemo } from "react";
import { SERIES } from "@/components/charts";
import { DataTable } from "@/components/DataTable";
import { Alert, ChartCard, EmptyState, PageHeader } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtDate, inr, parseISO, pct, pctSigned } from "@/lib/format";
import type { Portfolio } from "@/lib/types";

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
    const largest = hs.reduce((m, h) => Math.max(m, h.weight_pct ?? 0), 0);
    return { largest, ranked: sorted, gainers: sorted.slice(0, 5), laggards: sorted.slice(-5).reverse().filter((h) => !sorted.slice(0, 5).includes(h) || sorted.length <= 5), stale, concentrated, top5, losers, atCost: hs.filter((h) => h.valued_at_cost) };
  }, [hs]);

  return (
    <>
      <PageHeader title="Portfolio Review" description="A periodic health check of your holdings: performance, concentration and how current your prices are. Unrealised gain/loss only; no historical performance is inferred." />
      <Insight
        loading={loading && !data}
        icon={Target}
        tone={review.concentrated.length || review.losers.length ? "warn" : "teal"}
        headline={
          hs.length ? (
            <>
              {review.gainers[0] ? (
                <>
                  <b>{review.gainers[0].name}</b> leads with <b className="pos">{pctSigned(review.gainers[0].return_pct)}</b>
                  {review.losers.length ? (
                    <>
                      , while <span className="neg">{joinList(review.losers.slice(0, 2).map((h) => h.name))}</span> {review.losers.length === 1 ? "is" : "are"} below cost
                    </>
                  ) : (
                    <>, and every priced holding is above cost</>
                  )}
                  .{" "}
                </>
              ) : null}
              {review.concentrated.length ? (
                <>
                  {joinList(review.concentrated.map((h) => h.name))} {review.concentrated.length === 1 ? "alone holds" : "each hold"} <b>20% or more</b> of the portfolio.
                </>
              ) : (
                <>No single holding is above 20% of the portfolio.</>
              )}
            </>
          ) : null
        }
        facts={[
          hs.length > 5 && { label: "Top 5 holdings", value: `${pct(review.top5, 0)} of value` },
          review.stale.length > 0 && { label: "Prices to update", value: String(review.stale.length), tone: "warn" },
          review.atCost.length > 0 && { label: "Valued at cost", value: String(review.atCost.length), tone: "warn" },
        ]}
      />
      <div className="grid g-4">
        <StatTile icon={Layers} tone="ink" label="Holdings" value={String(hs.length)} sub={`${plural(review.losers.length, "holding")} below cost`} />
        {hs.length > 5 ? (
          <StatTile icon={Target} tone={review.top5 > 80 ? "warn" : "teal"} label="In your 5 largest" value={pct(review.top5, 0)} sub="Share of portfolio value" ring={{ value: review.top5, label: "Top 5 concentration" }} />
        ) : (
          <StatTile icon={Target} tone={review.largest >= 20 ? "warn" : "teal"} label="In your largest holding" value={pct(review.largest, 0)} sub="Share of portfolio value" ring={{ value: review.largest, label: "Largest holding's share" }} />
        )}
        <StatTile icon={AlertTriangle} tone={review.concentrated.length ? "warn" : "olive"} label="Holdings at 20% or more" value={String(review.concentrated.length)} sub={review.concentrated.length ? "Consider spreading risk" : "Nicely spread"} />
        <StatTile icon={Clock} tone={review.stale.length ? "warn" : "teal"} label="Prices older than 30 days" value={String(review.stale.length)} sub={`${review.atCost.length} valued at cost`} />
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
            <ChartCard title="Winners and laggards" subtitle="Return on cost for every priced holding" footer={<>Unrealised: nothing is booked until you sell.</>}>
              {review.ranked.length ? (
                <DivergingBars
                  posLabel="Up"
                  negLabel="Down"
                  zeroLabel="Flat"
                  format={(v) => pct(v)}
                  rows={review.ranked.map((h) => ({ key: h.id, label: h.name, sub: `${h.gain >= 0 ? "+" : "−"}${inr(Math.abs(h.gain))}`, value: h.return_pct ?? 0 }))}
                />
              ) : (
                <EmptyState title="Not enough priced holdings" compact />
              )}
            </ChartCard>
            <ChartCard title="Weight by holding" subtitle="Share of current portfolio value; the line marks 20%">
              <RankBars
                format={(v) => pct(v)}
                max={Math.max(25, ...hs.map((h) => h.weight_pct ?? 0))}
                markers={[{ at: 20, label: "20% concentration line" }]}
                rows={[...hs]
                  .sort((a, b) => (b.weight_pct ?? 0) - (a.weight_pct ?? 0))
                  .slice(0, 10)
                  .map((h) => ({ key: h.id, label: h.name, sub: inr(h.current_value), value: h.weight_pct ?? 0, color: (h.weight_pct ?? 0) >= 20 ? SERIES[1] : SERIES[0] }))}
              />
            </ChartCard>
          </div>
          <div className="section">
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
