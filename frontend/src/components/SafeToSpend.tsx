"use client";
import Link from "next/link";
import { CalendarClock, Wallet } from "lucide-react";
import { useApi } from "@/lib/api";
import { fmtDate, inr } from "@/lib/format";
import type { SafeToSpend } from "@/lib/money";
import { StatTile } from "./visuals";
import { lines, type Breakdown } from "./Explain";

export function safeBd(data: SafeToSpend): Breakdown {
  return {
    title: "Safe to spend till salary",
    formula: `Spendable bank money − everything due before ${fmtDate(data.next_salary, true)}`,
    lines: lines([
      ...data.accounts.map((a) => ({ label: a.name, value: a.balance, op: "+" as const })),
      ...data.dues.map((d) => ({ label: d.description, value: d.amount, op: "−" as const, note: `${d.status === "overdue" ? "overdue · " : ""}${fmtDate(d.due_date, true)}`, tone: d.status === "overdue" ? ("neg" as const) : undefined })),
    ], 12),
    total: { label: "Safe to spend", value: data.safe },
    foot: data.expected_from_friends > 0 ? `Not counted yet: ${inr(data.expected_from_friends)} friends should repay before payday. Emergency fund left out.` : "Emergency fund left out.",
  };
}

/** "Safe to spend until salary": spendable bank money minus every bill due before payday. */
export function SafeToSpendTile() {
  const { data } = useApi<SafeToSpend>("/api/money/safe-to-spend");
  if (!data) return <div className="card stat-tile skeleton" style={{ minHeight: 118 }} />;
  const neg = data.safe < 0;
  return (
    <StatTile
      icon={Wallet}
      tone={neg ? "neg" : "teal"}
      label="Safe to spend till salary"
      value={inr(data.safe)}
      breakdown={safeBd(data)}
      sub={
        <>
          {neg ? "Short by this much for bills due before " : `${inr(data.per_day)} a day for ${data.days_left} days, to `}
          {fmtDate(data.next_salary, true)} · <Link href="/money-flow#safe">how</Link>
        </>
      }
      meter={data.spendable > 0 ? { value: Math.max(0, Math.min(100, (data.due_total / data.spendable) * 100)), tone: neg ? "neg" : "ochre", label: "Share already promised to bills" } : undefined}
    />
  );
}

export function SafeToSpendCard() {
  const { data } = useApi<SafeToSpend>("/api/money/safe-to-spend");
  if (!data) return null;
  return (
    <section className="card card-pad" id="safe">
      <div className="flex between wrap" style={{ gap: 12 }}>
        <div>
          <div className="eyebrow">Safe to spend until your next salary</div>
          <div className={`serif big-num ${data.safe < 0 ? "neg" : ""}`}>{inr(data.safe)}</div>
          <div className="muted small">
            {data.safe > 0 ? <>About <b>{inr(data.per_day)}</b> a day for {data.days_left} days. </> : null}
            Next salary {fmtDate(data.next_salary)} ({data.next_salary_source}).
          </div>
        </div>
        <div className="safe-math">
          <div className="flex between"><span>Money in spendable accounts</span><b className="num">{inr(data.spendable)}</b></div>
          <div className="flex between"><span>Bills, EMIs, SIPs due before payday</span><b className="num neg">− {inr(data.due_total)}</b></div>
          <div className="flex between total"><span>Safe to spend</span><b className="num">{inr(data.safe)}</b></div>
          {data.expected_from_friends > 0 && (
            <div className="muted small" style={{ marginTop: 6 }}>Not counted yet: {inr(data.expected_from_friends)} friends should repay before payday.</div>
          )}
        </div>
      </div>
      {data.dues.length > 0 && (
        <div className="due-chips">
          <CalendarClock size={14} aria-hidden />
          {data.dues.slice(0, 8).map((d, i) => (
            <span key={i} className={`chip static ${d.status === "overdue" ? "neg" : ""}`}>
              {d.description} · {inr(d.amount)} · {fmtDate(d.due_date, true)}
            </span>
          ))}
          {data.dues.length > 8 && <Link href="/obligations" className="small">+{data.dues.length - 8} more</Link>}
        </div>
      )}
      {data.stale_balances.length > 0 && (
        <p className="muted small" style={{ marginBottom: 0 }}>
          Balances older than a week: {data.stale_balances.join(", ")}. <Link href="/accounts">Update them</Link> for an exact figure.
        </p>
      )}
      {data.accounts.length === 0 && <p className="muted small">Add a savings account to see this. Emergency-fund accounts are left out on purpose.</p>}
    </section>
  );
}
