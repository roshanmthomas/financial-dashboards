"use client";
import Link from "next/link";
import { FileUp } from "lucide-react";
import { useApi } from "@/lib/api";
import { fmtMonth, inr } from "@/lib/format";
import { MonthPicker, useGlobalMonth } from "@/lib/month";
import { OTHER, SERIES } from "./charts";
import { ChartCard, EmptyState } from "./ui";
import { SegmentBar } from "./visuals";

type CardSpendData = { month: string; cards: { card_id: number; card: string; total: number; count: number; categories: { category: string; amount: number }[] }[] };

/** What each card was used for in a month (v29.9), from card spends or imported statements. */
export function CardSpend() {
  const [month, setMonth] = useGlobalMonth();
  const { data } = useApi<CardSpendData>(`/api/money/card-spend?month=${month}`);
  const cats = Array.from(new Set((data?.cards ?? []).flatMap((c) => c.categories.map((x) => x.category))));
  const color = (c: string) => (c === "Uncategorised" ? OTHER : SERIES[cats.indexOf(c) % SERIES.length]);
  return (
    <ChartCard
      title="What each card was used for"
      subtitle={`${fmtMonth(month, true)} · from card spends you added or imported. Paying the bill is a transfer, so nothing is counted twice.`}
      action={<MonthPicker month={month} onChange={setMonth} />}
    >
      {!data || data.cards.length === 0 ? (
        <EmptyState
          compact
          icon={FileUp}
          title="No card spends recorded this month"
          description="Import the card statement (CSV) and every spend gets a category, so you can see where each card's bill came from."
          action={<Link className="btn sm primary" href="/close#import">Import a statement</Link>}
        />
      ) : (
        <div className="bucket-list">
          {data.cards.map((c) => (
            <div key={c.card_id}>
              <div className="flex between" style={{ marginBottom: 6 }}>
                <span className="cell-main">{c.card} <span className="muted small">· {c.count} spends</span></span>
                <b className="num">{inr(c.total)}</b>
              </div>
              <SegmentBar height={10} legend={false} parts={c.categories.map((x) => ({ label: x.category, value: x.amount, color: color(x.category) }))} />
              <div className="cell-sub" style={{ marginTop: 4 }}>{c.categories.slice(0, 5).map((x) => `${x.category} ${inr(x.amount)}`).join(" · ")}</div>
            </div>
          ))}
          <Link className="small" href="/close#import">Import another statement</Link>
        </div>
      )}
    </ChartCard>
  );
}
