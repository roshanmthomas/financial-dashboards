"use client";
import Link from "next/link";
import { CalendarClock, CheckCircle2, Circle, AlertCircle } from "lucide-react";
import { CardSpend } from "@/components/CardSpend";
import { Insight } from "@/components/Insight";
import { NettingPanel } from "@/components/NettingPanel";
import { Alert, EmptyState, LoadingState, PageHeader, Tabs, useTab } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr } from "@/lib/format";
import { monthState, useGlobalMonth } from "@/lib/month";

type Plan = {
  commitments_total: number; commitments_paid: number; still_due: number;
  items: { source: string; group: string; description: string; due_date: string; amount: number; paid: boolean; overdue: boolean; own_share?: boolean }[];
};
const TABS = ["bills", "cards", "people"] as const;

/** v29.28: what had to be paid in the picked month: set bills, card bills, and settling up with people. */
export default function BillsPage() {
  const [month] = useGlobalMonth();
  const [tab, setTab] = useTab(TABS);
  return (
    <>
      <PageHeader title="Bills" description="What has to be paid in the month: SIPs, EMIs, premiums, card bills and money between you and people." />
      <Tabs tabs={[{ value: "bills", label: "Bills, EMIs & SIPs" }, { value: "cards", label: "Card bills" }, { value: "people", label: "Settle with people" }]} value={tab} onChange={setTab} />
      {tab === "bills" && <MonthBills month={month} />}
      {tab === "cards" && <CardSpend />}
      {tab === "people" && <NettingPanel />}
    </>
  );
}

function MonthBills({ month }: { month: string }) {
  const { data, loading, error } = useApi<Plan>(`/api/money/plan?month=${month}`);
  const name = fmtMonth(month, true);
  const past = monthState(month) === "past";
  if (error) return <Alert tone="error">{error}</Alert>;
  if (loading && !data) return <LoadingState height={300} />;
  if (!data) return null;
  const items = data.items.filter((i) => !i.own_share);
  const due = items.filter((i) => !i.paid);
  const paid = items.filter((i) => i.paid);
  return (
    <>
      <Insight
        icon={CalendarClock}
        eyebrow={name}
        tone={due.some((i) => i.overdue) ? "warn" : "teal"}
        headline={
          !items.length ? null : due.length === 0 ? <>Every bill of {name} is paid: <b>{inr(data.commitments_paid)}</b>.</> : (
            <><b>{inr(data.still_due)}</b> {past ? "was never marked as paid" : "is still to pay"}{data.commitments_paid > 0 ? <>, and {inr(data.commitments_paid)} is paid</> : null}.</>
          )
        }
      />
      <section className="card">
        {items.length === 0 ? <EmptyState icon={CalendarClock} title={`No bills set up for ${name}`} description="Add SIPs, loans, premiums or fixed bills once; they then appear every month." /> : (
          <>
            <BillList title={past ? "Not marked as paid" : "Still to pay"} items={due} />
            <BillList title="Paid" items={paid} />
          </>
        )}
      </section>
      {due.length > 0 && <p className="muted small">Paid one of these? Mark it on <Link href="/obligations">Upcoming bills</Link>, or add the payment: Kosh matches the same amount by itself.</p>}
    </>
  );
}

function BillList({ title, items }: { title: string; items: Plan["items"] }) {
  if (!items.length) return null;
  return (
    <div className="bill-list">
      <div className="bill-head"><span>{title}</span><b className="num">{inr(items.reduce((s, i) => s + i.amount, 0))}</b></div>
      <ul>
        {items.map((i, n) => {
          const Icon = i.paid ? CheckCircle2 : i.overdue ? AlertCircle : Circle;
          return (
            <li key={n}>
              <Icon size={18} className={i.paid ? "pos" : i.overdue ? "warn" : "muted"} aria-hidden />
              <span><b>{i.description}</b><small>{i.group} · {i.paid ? "was due" : "due"} {fmtDate(i.due_date, true)}{i.overdue ? " · date has passed" : ""}</small></span>
              <b className="num">{inr(i.amount)}</b>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
