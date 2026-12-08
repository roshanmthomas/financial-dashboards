"use client";
import Link from "next/link";
import { useState } from "react";
import { CalendarClock, FileUp } from "lucide-react";
import { useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr } from "@/lib/format";
import { MonthPicker, useGlobalMonth } from "@/lib/month";
import { OTHER, SERIES } from "./charts";
import { ChartCard, EmptyState } from "./ui";
import { SegmentBar } from "./visuals";

type Named = { name: string; amount: number };
type CardBill = {
  card_id: number; card: string; by_cycle: boolean; cycle_start: string; statement_date: string; due_date: string | null; future: boolean;
  spends: number; for_others: number; for_people: { person: string; amount: number }[]; count: number;
  categories: { category: string; amount: number }[];
  emis: (Named & { person: string | null })[]; emi_total: number;
  scheduled: (Named & { date: string })[]; scheduled_total: number; total: number;
};
type CardSpendData = { month: string; cards: CardBill[] };

/**
 * What each card was used for, by bill (v29.15): pick the month the bill is due.
 * Spends in that billing cycle by category, plus what is already committed to the
 * bill: card EMIs and premiums/bills charged to the card. Future months work too.
 */
export function CardSpend() {
  const [globalMonth] = useGlobalMonth();
  const [month, setMonth] = useState(globalMonth);
  const { data } = useApi<CardSpendData>(`/api/money/card-spend?month=${month}`);
  const cats = Array.from(new Set((data?.cards ?? []).flatMap((c) => c.categories.map((x) => x.category))));
  const color = (c: string) => (c === "Uncategorised" ? OTHER : SERIES[cats.indexOf(c) % SERIES.length]);
  return (
    <ChartCard
      title="What each card was used for"
      subtitle={`Bills due in ${fmtMonth(month, true)}: spends in each card's billing cycle, plus card EMIs and premiums charged to it. Paying the bill is a transfer, so nothing is counted twice.`}
      action={<MonthPicker month={month} onChange={setMonth} futureMonths={12} />}
    >
      {!data || data.cards.length === 0 ? (
        <EmptyState
          compact
          icon={FileUp}
          title="Nothing on a card bill this month"
          description="Add a statement day and due day to each card, and import the card statement (CSV) so every spend gets a category."
          action={<Link className="btn sm primary" href="/close#import">Import a statement</Link>}
        />
      ) : (
        <div className="bucket-list">
          {data.cards.map((c) => (
            <div key={c.card_id} className="card-bill">
              <div className="flex between" style={{ marginBottom: 4, gap: 8 }}>
                <span className="cell-main">{c.card}</span>
                <b className="num">{inr(c.total)}</b>
              </div>
              <div className="cell-sub" style={{ marginBottom: 6 }}>
                {c.by_cycle ? (
                  <>Spends {fmtDate(c.cycle_start, true)} – {fmtDate(c.statement_date, true)}{c.due_date ? <> · due {fmtDate(c.due_date)}</> : null}{c.future ? " · statement not out yet" : ""}</>
                ) : (
                  <>Calendar month (add a statement day to this card to follow its billing cycle)</>
                )}
              </div>
              {c.spends > 0 && (
                <>
                  <SegmentBar height={10} legend={false} parts={c.categories.map((x) => ({ label: x.category, value: x.amount, color: color(x.category) }))} />
                  <div className="cell-sub" style={{ marginTop: 4 }}>
                    Your spends {inr(c.spends)} ({c.count} rows): {c.categories.slice(0, 4).map((x) => `${x.category} ${inr(x.amount)}`).join(" · ")}
                  </div>
                </>
              )}
              {(c.emis.length > 0 || c.scheduled.length > 0 || c.for_others > 0) && (
                <ul className="bill-commit">
                  {c.emis.map((e) => (
                    <li key={`e${e.name}`}><CalendarClock size={13} /> <span>{e.name}{e.person ? ` (${e.person} repays)` : ""}</span><b className="num">{inr(e.amount)}</b></li>
                  ))}
                  {c.scheduled.map((s) => (
                    <li key={`s${s.name}${s.date}`}><CalendarClock size={13} /> <span>{s.name} · {fmtDate(s.date, true)} (expected)</span><b className="num">{inr(s.amount)}</b></li>
                  ))}
                  {c.for_people.map((p) => (
                    <li key={`p${p.person}`}><span>Paid for {p.person} (they owe you)</span><b className="num">{inr(p.amount)}</b></li>
                  ))}
                </ul>
              )}
            </div>
          ))}
          <Link className="small" href="/close#import">Import another statement</Link>
        </div>
      )}
    </ChartCard>
  );
}
