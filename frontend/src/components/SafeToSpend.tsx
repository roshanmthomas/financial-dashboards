"use client";
import Link from "next/link";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useApi } from "@/lib/api";
import { fmtDate, inr } from "@/lib/format";
import type { SafeToSpend } from "@/lib/money";

/**
 * v29.29: what is really free. The bank balance alone looks like money to spend
 * when a card bill is waiting, so this takes off every unpaid card bill, every
 * swipe already made for a later bill and everything else due before payday,
 * and shows each step.
 */
export function SafeToSpendCard() {
  const { data } = useApi<SafeToSpend>("/api/money/safe-to-spend");
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <div className="card skeleton" style={{ minHeight: 190 }} />;
  const pay = fmtDate(data.next_salary, true);
  const pick = (g: string) => data.dues.filter((d) => d.group === g).map((d) => ({ label: d.description, amount: d.amount, date: d.due_date, late: d.status === "overdue" }));
  const rows = [
    { key: "bank", label: "In your bank accounts today", hint: "Your emergency fund is left out", amount: data.spendable, minus: false, items: data.accounts.map((a) => ({ label: a.name, amount: a.balance, date: "", late: false })) },
    { key: "bills", label: "Credit card bills not paid yet", hint: `Due before your next salary on ${pay}`, amount: data.card_bills_total, minus: true, items: pick("card_bill") },
    { key: "later", label: "Already swiped, on the next card bills", hint: "You will pay these from a later salary, but the money is spent", amount: data.card_later_total, minus: true, items: pick("card_later") },
    { key: "other", label: "SIPs, EMIs, premiums and dues", hint: `Leaving your bank before ${pay}`, amount: data.other_total, minus: true, items: pick("other") },
  ].filter((r) => r.key === "bank" || r.amount >= 1);
  const wrong = data.wrong_balances;
  return (
    <section className="card free-card" id="safe">
      <div className="free-head">
        <div>
          <span>Free to spend</span>
          {/* A minus savings balance cannot be real: show the steps, not a wrong answer. */}
          {wrong.length ? <b className="free-todo">Needs your real bank balance</b> : <b className={`num ${data.safe < 0 ? "neg" : "pos"}`}>{inr(data.safe)}</b>}
          <small>
            {wrong.length ? <>Once it is right, Kosh takes off {inr(data.due_total)} of card bills and dues and shows what is left.</> : data.safe >= 0
              ? <>What is left after every card bill and every payment due. {data.per_day >= 1 && <>About <b>{inr(data.per_day)}</b> a day until {pay}.</>}</>
              : <>Your bills are this much more than the money in your bank.</>}
          </small>
        </div>
      </div>
      {wrong.length > 0 && (
        <p className="free-warn">Kosh shows a minus balance for {wrong.join(" and ")}, which cannot be right. <Link href="/accounts">Type the real balance</Link></p>
      )}
      <ul className="free-rows">
        {rows.map((r) => {
          const on = open === r.key;
          return (
            <li key={r.key}>
              <button type="button" aria-expanded={on} disabled={!r.items.length} onClick={() => setOpen(on ? null : r.key)}>
                <span><b>{r.label}</b><small>{r.hint}</small></span>
                <b className="num">{r.minus ? "− " : ""}{inr(r.amount)}</b>
                <ChevronDown size={17} aria-hidden className={on ? "up" : ""} />
              </button>
              {on && (
                <ul className="stmt-details">
                  {r.items.map((i, n) => <li key={n}><span>{i.label}{i.date && <small className={i.late ? "neg" : ""}>{i.late ? "was due" : "due"} {fmtDate(i.date, true)}</small>}</span><b className="num">{inr(i.amount)}</b></li>)}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {(data.expected_from_friends >= 1 || (!wrong.length && data.stale_balances.length > 0)) && (
        <p className="free-foot">
          {data.expected_from_friends >= 1 && <>People should pay you back {inr(data.expected_from_friends)} of this; it is not added until it arrives. </>}
          {!wrong.length && data.stale_balances.length > 0 && <>Balance older than a week: {data.stale_balances.join(", ")}. <Link href="/accounts">Update</Link></>}
        </p>
      )}
    </section>
  );
}
