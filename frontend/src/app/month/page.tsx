"use client";
import Link from "next/link";
import { Plus } from "lucide-react";
import { openQuickAdd } from "@/components/AppShell";
import { MonthTrendChart } from "@/components/charts";
import { MonthStatement, type MonthData } from "@/components/MonthStatement";
import { SaveMore } from "@/components/SaveMore";
import { ChartCard, EmptyState, ErrorState, LoadingState, PageHeader } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr } from "@/lib/format";
import { useGlobalMonth } from "@/lib/month";

/** v29.28: one month on one page: what came in, where it went, what is left, what to cut. */
export default function MonthPage() {
  const [month, setMonth] = useGlobalMonth();
  const { data: d, loading, error, reload } = useApi<MonthData>(`/api/money/month?month=${month}`);
  const full = fmtMonth(month, true);
  return (
    <>
      <PageHeader
        title={d && d.has_records && d.income > 0
          ? d.left >= 0 ? `${inr(d.left)} ${d.state === "past" ? "was left over" : "should be left"} in ${full.split(" ")[0]}` : `${full.split(" ")[0]} is short by ${inr(-d.left)}`
          : `${full} at a glance`}
        description="What came in, where every rupee went, and what you can cut next month."
        actions={<button className="btn primary" onClick={openQuickAdd}><Plus size={15} /> Add income or expense</button>}
      />
      {error && <ErrorState message={error} onRetry={reload} />}
      {loading && !d ? <LoadingState height={420} /> : !d ? null : !d.has_records && d.state === "past" ? (
        <div className="card"><EmptyState title={`Nothing was recorded in ${full}`} description="Pick another month above, or add that month's salary and spends." action={<button className="btn primary sm" onClick={openQuickAdd}>Add an entry</button>} /></div>
      ) : (
        <>
          <div className="grid month-main">
            <div className="month-col">
              <MonthStatement d={d} />
              <PersonalSpending d={d} />
            </div>
            <div className="month-col">
              <SaveMore data={d.save_more} month={month} />
            <ChartCard title="How this compares" subtitle="Spent and saved, six months up to this one. Tap a month to open it.">
              <MonthTrendChart rows={d.trend} selected={month} onPick={setMonth} />
            </ChartCard>
            </div>
          </div>
        </>
      )}
    </>
  );
}

function PersonalSpending({ d }: { d: MonthData }) {
  const cats = d.personal_categories.slice(0, 7);
  const rest = d.personal_categories.slice(7).reduce((s, c) => s + c.amount, 0);
  const max = Math.max(...cats.map((c) => Math.max(c.amount, c.usual ?? 0)), 1);
  const showUsual = cats.some((c) => c.usual != null);
  return (
    <ChartCard
      title={`What you spent in ${fmtMonth(d.month, true).split(" ")[0]}`}
      subtitle={`Personal spends on the day you made them. What you swipe now comes in a later card bill.${showUsual ? ` The line marks your usual (average of ${d.usual_months} earlier month${d.usual_months === 1 ? "" : "s"}).` : ""}`}
      action={<b className="num">{inr(d.personal)}</b>}
    >
      {cats.length === 0 ? <EmptyState compact title="No personal spending yet" /> : (
        <>
          <ul className="usual-bars">
            {cats.map((c) => {
              const over = c.usual != null && c.amount > c.usual * 1.15 && c.amount - c.usual >= 500;
              return (
                <li key={c.category}>
                  <div><span>{c.category}</span><span>{over && <small className="warn">{inr(c.amount - (c.usual ?? 0))} above usual</small>}<b className="num">{inr(c.amount)}</b></span></div>
                  <div className="usual-track">
                    <i className={over ? "over" : ""} style={{ width: `${(c.amount / max) * 100}%` }} />
                    {c.usual != null && <em style={{ left: `${(c.usual / max) * 100}%` }} title={`Usual ${inr(c.usual)}`} />}
                  </div>
                </li>
              );
            })}
          </ul>
          {rest > 0 && <p className="muted small" style={{ margin: "10px 0 0" }}>Everything else: {inr(rest)}</p>}
          {d.biggest[0] && <p className="small" style={{ margin: "12px 0 0" }}>Biggest single spend: <b>{d.biggest[0].description}</b>, {inr(d.biggest[0].amount)} on {fmtDate(d.biggest[0].date, true)}. <Link href="/expenses">See every expense</Link></p>}
        </>
      )}
    </ChartCard>
  );
}
