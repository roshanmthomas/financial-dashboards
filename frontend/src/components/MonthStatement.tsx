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
import { fmtDate, fmtMonth, inr } from "@/lib/format";
import { MIN_PART, SERIES, WARN } from "./charts";

export type MonthData = {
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
  const lines: Line[] = [
    { key: "fixed", label: "Fixed bills", hint: "Rent, premiums, school fees and other set bills", amount: d.fixed_bills, color: SERIES[2], details: rows(d.fixed_items.map((i) => ({ label: i.description, amount: i.amount, note: fmtDate(i.date, true) }))) },
    { key: "personal", label: "Personal spending", hint: "Food, shopping, travel and everything else you chose", amount: d.personal, color: SERIES[1], details: rows(d.personal_categories.map((c) => ({ label: c.category, amount: c.amount }))), href: "/expenses", cta: "See every expense" },
    { key: "emis", label: "Loan EMIs paid", hint: "Loans you are repaying", amount: d.emis, color: SERIES[4], href: "/loans", cta: "See loans" },
    { key: "invested", label: "Invested", hint: "SIPs, RDs, EPF, PPF and shares", amount: d.invested, color: SERIES[3], href: "/investments", cta: "See investments" },
    { key: "repaid", label: "Paid back to people", hint: "Money you returned", amount: d.repaid_people, color: SERIES[6], href: "/people", cta: "See people" },
    {
      key: "due", label: d.state === "past" ? "Not marked as paid" : "Still to pay", hint: d.state === "past" ? "Planned bills with no payment recorded" : "Bills, EMIs and SIPs due this month", amount: d.still_due, color: WARN,
      details: rows(d.due_items.map((i) => ({ label: i.description, amount: i.amount, note: `${fmtDate(i.due_date, true)}${i.overdue ? " · overdue" : ""}` }))), href: "/bills", cta: "See all bills",
    },
    { key: "chits", label: "Your share of chits", hint: "What you pay after others' shares", amount: d.own_share, color: SERIES[5], href: "/bills/?tab=people", cta: "See settling with people" },
    { key: "cover", label: "People pay you for their EMIs", hint: "Their share of EMIs on your card or loan", amount: d.friends_cover, color: "var(--positive)", plus: true, href: "/bills/?tab=people", cta: "See settling with people" },
  ].filter((l) => l.amount >= MIN_PART);
  // Money in is the same income figure every page shows. What people pay back for
  // their own EMIs is its own "+" line, so the statement still adds up.
  const inTotal = d.income;
  const outs = lines.filter((l) => !l.plus);
  const out = outs.reduce((s, l) => s + l.amount, 0);
  const base = Math.max(inTotal + d.friends_cover, out, 1);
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
