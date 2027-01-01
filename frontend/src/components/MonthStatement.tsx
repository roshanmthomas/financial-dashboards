"use client";
/**
 * v29.28: the month read top to bottom like a bank statement: what came in,
 * each place it went, what should be left. Every line opens its details.
 * All figures come from /api/money/month, which reuses the same calculations
 * as the other pages, so the last line equals "Left" everywhere else.
 */
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { useState, type ReactNode } from "react";
import { fmtDate, fmtMonth, inr, shiftMonth } from "@/lib/format";
import { MIN_PART, SERIES, WARN } from "./charts";

/** v29.29: what one month's salary pays: card bills by due date, and what leaves the bank. */
export type Pay = {
  card_bills: { card_id: number; card: string; payable: number; paid: boolean; paid_on: string | null; basis: "paid" | "statement" | "estimated" | "recorded"; due_date: string | null; parts: { label: string; amount: number }[] }[];
  cards_total: number; cards_unpaid: number;
  fixed_items: { description: string; amount: number; date: string }[]; bank_fixed: number;
  bank_categories: { category: string; amount: number }[]; bank_personal: number; bank_spent: number;
  invested: number; emis: number; still_due: number;
  due_items: { description: string; amount: number; due_date: string; overdue: boolean }[];
  cover: number; cover_items: { label: string; amount: number }[];
};
/** Everything of the month not paid yet: card bills and what still leaves the bank. */
export const toPay = (p: Pay) => p.cards_unpaid + p.still_due;

const BASIS: Record<string, string> = { statement: "bill amount you typed", estimated: "worked out from the card balance", recorded: "from the spends in Kosh" };

export type MonthData = {
  pay: Pay;
  month: string; state: "past" | "current" | "future"; has_records: boolean;
  income: number; salary: number; other_income: number; expected_salary: number | null;
  spent: number; fixed_bills: number; personal: number;
  fixed_items: { description: string; amount: number; date: string }[];
  invested: number; emis: number; repaid_people: number; still_due: number; own_share: number; friends_cover: number;
  left: number; left_if_salary: number | null;
  due_items: { description: string; amount: number; due_date: string; group: string; overdue: boolean }[];
  commitments_total: number; commitments_paid: number; unrecorded_out: number;
  personal_categories: { category: string; amount: number; usual: number | null; kind: "need" | "want" | "unsorted" }[];
  usual_months: number; usual_personal: number | null;
  biggest: { id: number; date: string; description: string; category: string | null; amount: number }[];
  trend: { month: string; income: number; spent: number; saved: number }[];
  save_more: {
    based_on: string; months_compared: number; total: number;
    ideas: { kind: "fees" | "above_usual" | "trim" | "repeat"; title: string; category: string | null; spent: number; usual: number | null; target: number; save: number; example: boolean; detail: string; budget_id: number | null; budget: number | null }[];
    goal: { id: number; name: string; remaining: number; target_date: string | null } | null;
  };
};

type Line = { key: string; label: string; hint: string; amount: number; color: string; plus?: boolean; details?: ReactNode; href?: string; cta?: string };

const rows = (items: { label: string; amount: number; note?: string }[]) => (
  <ul className="stmt-details">
    {items.map((i, n) => (
      <li key={n}><span>{i.label}{i.note && <small>{i.note}</small>}</span><b className="num">{inr(i.amount)}</b></li>
    ))}
  </ul>
);

export function MonthStatement({ d }: { d: MonthData }) {
  const [open, setOpen] = useState<string | null>(null);
  const name = fmtMonth(d.month, true).split(" ")[0];
  const p = d.pay;
  const prev = fmtMonth(shiftMonth(d.month, -1), true).split(" ")[0];
  const unpaid = p.cards_unpaid >= 1;
  const lines: Line[] = [
    {
      key: "cards", label: `Card bills due in ${name}`, hint: `Mostly what you swiped in ${prev}${unpaid ? `. ${inr(p.cards_unpaid)} still to pay` : p.cards_total >= 1 ? ". All paid" : ""}`, amount: p.cards_total, color: SERIES[2],
      details: (
        <ul className="stmt-details">
          {p.card_bills.map((b) => (
            <li key={b.card_id} className="bill-parts">
              <span>
                <b>{b.card}</b>
                <small>{b.paid ? `Paid${b.paid_on ? ` ${fmtDate(b.paid_on, true)}` : ""}` : `Due ${b.due_date ? fmtDate(b.due_date, true) : "this month"}, ${BASIS[b.basis] ?? ""}`}</small>
                {b.parts.map((x, n) => <small key={n}>{x.label}: {x.amount < 0 ? "− " : ""}{inr(Math.abs(x.amount))}</small>)}
              </span>
              <b className="num">{inr(b.payable)}</b>
            </li>
          ))}
        </ul>
      ), href: "/autopay", cta: "See card dates",
    },
    { key: "fixed", label: "Fixed bills from your bank", hint: "Rent, premiums, school fees and other set bills", amount: p.bank_fixed, color: SERIES[0], details: rows(p.fixed_items.map((i) => ({ label: i.description, amount: i.amount, note: fmtDate(i.date, true) }))) },
    { key: "personal", label: "Paid by UPI, bank or cash", hint: "Spends that left your bank this month", amount: p.bank_personal, color: SERIES[7], details: rows(p.bank_categories.map((c) => ({ label: c.category, amount: c.amount }))), href: "/expenses", cta: "See every expense" },
    { key: "emis", label: "Loan EMIs from your bank", hint: "EMIs on a card are inside the card bill", amount: p.emis, color: SERIES[4], href: "/loans", cta: "See loans" },
    { key: "invested", label: "Invested", hint: "SIPs, RDs, EPF, PPF and shares", amount: p.invested, color: SERIES[3], href: "/investments", cta: "See investments" },
    { key: "repaid", label: "Paid back to people", hint: "Money you returned", amount: d.repaid_people, color: SERIES[6], href: "/people", cta: "See people" },
    {
      key: "due", label: d.state === "past" ? "Not marked as paid" : "Still to pay from your bank", hint: d.state === "past" ? "Planned bills with no payment recorded" : "EMIs, SIPs and premiums due this month", amount: p.still_due, color: WARN,
      details: rows(p.due_items.map((i) => ({ label: i.description, amount: i.amount, note: `${fmtDate(i.due_date, true)}${i.overdue ? " · overdue" : ""}` }))), href: "/bills", cta: "See all bills",
    },
    { key: "chits", label: "Your share of chits", hint: "What you pay after others' shares", amount: d.own_share, color: SERIES[5], href: "/people", cta: "See people" },
    { key: "cover", label: "People pay you back", hint: "Their EMIs and what you bought for them on your card", amount: p.cover, color: "var(--positive)", plus: true, details: rows(p.cover_items), href: "/people", cta: "See people" },
  ].filter((l) => l.amount >= MIN_PART);
  // Money in is the same income figure every page shows. What people pay back for
  // their own EMIs is its own "+" line, so the statement still adds up.
  const inTotal = d.income;
  const outs = lines.filter((l) => !l.plus);
  const out = outs.reduce((s, l) => s + l.amount, 0);
  const base = Math.max(inTotal + p.cover, out, 1);
  return (
    <section className="card stmt">
      <div className="stmt-in">
        <div>
          <span className="stmt-cap">Money in</span>
          <b className="num stmt-big">{inr(inTotal)}</b>
        </div>
        <ul>
          <li><span>Salary</span><b className="num">{d.salary > 0 ? inr(d.salary) : "Not added yet"}</b></li>
          {d.other_income >= 1 && <li><span>Other income</span><b className="num">{inr(d.other_income)}</b></li>}
        </ul>
      </div>

      <div className="stmt-bar" role="img" aria-label={`Where ${name}'s money went: ${outs.map((l) => `${l.label} ${inr(l.amount)}`).join(", ")}${d.left > 0 ? `, left ${inr(d.left)}` : ""}`}>
        {outs.map((l) => <i key={l.key} style={{ width: `${(l.amount / base) * 100}%`, background: l.color }} />)}
        {d.left > 0 && <i className="left" style={{ width: `${(d.left / base) * 100}%` }} />}
      </div>

      <div className="stmt-lines">
        {lines.length === 0 && <p className="muted small" style={{ padding: "14px 20px", margin: 0 }}>Nothing has gone out yet.</p>}
        {lines.map((l) => {
          const on = open === l.key;
          return (
            <div key={l.key} className={`stmt-line ${on ? "open" : ""}`}>
              <button type="button" onClick={() => setOpen(on ? null : l.key)} aria-expanded={on}>
                <i style={{ background: l.color }} aria-hidden />
                <span className="stmt-name"><b>{l.label}</b><small>{l.hint}</small></span>
                <span className="stmt-amt"><b className={`num ${l.plus ? "pos" : ""}`}>{l.plus ? "+" : "−"} {inr(l.amount)}</b>{inTotal > 0 && !l.plus && <small>{Math.round((l.amount / inTotal) * 100)}% of money in</small>}</span>
                <ChevronDown size={18} aria-hidden />
              </button>
              {on && (
                <div className="stmt-open">
                  {l.details}
                  {l.href && <Link className="btn sm" href={l.href}>{l.cta}</Link>}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className={`stmt-left ${d.left < 0 ? "short" : ""}`}>
        <div>
          <b>{d.left < 0 ? "Short by" : d.state === "past" ? "Left over" : "Should be left"}</b>
          <small>{d.left < 0 ? "More is going out than came in" : d.state === "past" ? `After everything in ${name}` : "After every bill above is paid"}</small>
        </div>
        <b className="num stmt-big">{inr(Math.abs(d.left))}</b>
      </div>
      {d.left_if_salary != null && <p className="stmt-note">Your {name} salary is not added yet. With your usual {inr(d.expected_salary)}, {inr(Math.abs(d.left_if_salary))} {d.left_if_salary < 0 ? "would be missing" : "should be left"}.</p>}
      {d.unrecorded_out >= 1 && <p className="stmt-note"><b>{inr(d.unrecorded_out)}</b> left your bank with no record of where it went. <Link href="/close">Find it</Link></p>}
    </section>
  );
}
