"use client";
import { listBd } from "@/lib/breakdowns";
import { AlertOctagon, CalendarClock, CalendarRange, CircleHelp, Plus } from "lucide-react";
import { DonutChart, INK, SERIES, StackedBarChart } from "@/components/charts";
import { useMemo, useState } from "react";
import { DataTable } from "@/components/DataTable";
import { ObligationTable } from "@/components/domain";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { Alert, ChartCard, EmptyState, PageHeader, Segmented, StatusBadge, Tabs } from "@/components/ui";
import { StatTile } from "@/components/visuals";
import { useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr, monthKey, shiftMonth, titleCase } from "@/lib/format";
import type { Obligation, Row } from "@/lib/types";

const KINDS = ["Mutual fund SIP", "ETF SIP", "Loan EMI", "Insurance premium", "LIC premium", "Credit card payment", "Personal repayment"];

import { Insight } from "@/components/Insight";

export default function ObligationsPage() {
  const [days, setDays] = useState(60);
  const [view, setView] = useState<"list" | "calendar" | "recurring">("list");
  const [kind, setKind] = useState("");
  const obs = useApi<Obligation[]>(`/api/obligations/upcoming?days=${Math.max(days, 100)}`);
  const recurring = useApi<Row[]>("/api/recurring-obligations");
  const ed = useResourceEditor("recurring-obligations");
  const accounts = useApi<Row[]>("/api/accounts");

  const inWindow = useMemo(() => (obs.data ?? []).filter((o) => o.days_remaining <= days && (!kind || o.kind === kind)), [obs.data, days, kind]);
  const unpaid = inWindow.filter((o) => o.status !== "paid");
  const overdue = unpaid.filter((o) => o.status === "overdue");
  const next30 = unpaid.filter((o) => o.days_remaining <= 30 && o.days_remaining >= 0);
  const kinds = Array.from(new Set([...KINDS, ...(obs.data ?? []).map((o) => o.kind)]));
  /** Fixed colour per obligation type so a type keeps its colour across filters. */
  const KIND_COLOR: Record<string, string> = {
    "Mutual fund SIP": SERIES[0],
    "ETF SIP": SERIES[5],
    "Loan EMI": SERIES[2],
    "Insurance premium": SERIES[3],
    "LIC premium": SERIES[1],
    "Credit card payment": SERIES[4],
    "Personal repayment": SERIES[6],
    Rent: SERIES[7],
    "Post Office RD": INK,
  };
  const kindColor = (k: string) => KIND_COLOR[k] ?? SERIES[(kinds.indexOf(k) + 3) % SERIES.length];
  const byMonth = useMemo(() => {
    const m = new Map<string, Record<string, string | number>>();
    const present = new Set<string>();
    unpaid.forEach((o) => {
      const k = o.due_date.slice(0, 7);
      const r = m.get(k) ?? { month: k };
      r[o.kind] = Number(r[o.kind] ?? 0) + o.amount;
      present.add(o.kind);
      m.set(k, r);
    });
    return { rows: Array.from(m.values()).sort((a, b) => String(a.month).localeCompare(String(b.month))), series: kinds.filter((k) => present.has(k)) };
  }, [unpaid, kinds]);
  const byKind = useMemo(() => {
    const m = new Map<string, number>();
    unpaid.forEach((o) => m.set(o.kind, (m.get(o.kind) ?? 0) + o.amount));
    return Array.from(m.entries()).map(([k, v]) => ({ key: k, label: k, value: v }));
  }, [unpaid]);

  return (
    <>
      <PageHeader
        title="Upcoming Obligations"
        description="Generated from confirmed schedules: SIPs, loan EMIs, insurance and LIC premiums, credit card dues, repayment plans and your recurring bills. Estimated amounts are labelled."
        actions={<button className="btn primary" onClick={() => ed.create()}><Plus size={15} /> Add recurring obligation</button>}
      />
      {(() => {
        const need30 = next30.reduce((a, o) => a + o.amount, 0);
        const overdueAmt = overdue.reduce((a, o) => a + o.amount, 0);
        const cash = (accounts.data ?? [])
          // v29.16: spendable accounts only; the emergency fund is not for bills
          .filter((a) => !a.archived && !a.is_emergency_fund && a.include_in_networth !== false && ["savings", "current", "wallet", "cash"].includes(String(a.kind)))
          .reduce((a, x) => a + Number(x.current_balance), 0);
        const nextUp = unpaid.filter((o) => o.status !== "overdue").sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
        const heaviest = [...byKind].sort((a, b) => b.value - a.value)[0];
        return (
          <Insight
            loading={obs.loading && !obs.data}
            icon={CalendarClock}
            tone={overdue.length ? "neg" : cash > 0 && cash < need30 ? "warn" : "teal"}
            headline={
              obs.data ? (
                unpaid.length ? (
                  <>
                    {overdue.length > 0 && (
                      <>
                        <span className="neg">
                          {overdue.length === 1 ? "One payment" : `${overdue.length} payments`} ({inr(overdueAmt)}) {overdue.length === 1 ? "is" : "are"} overdue.
                        </span>{" "}
                      </>
                    )}
                    You need <b>{inr(need30)}</b> for {next30.length} payment{next30.length === 1 ? "" : "s"} in the next 30 days
                    {cash > 0 ? (
                      cash >= need30 + overdueAmt ? (
                        <>, and your spendable balance of {inr(cash)} covers it (emergency fund left out).</>
                      ) : (
                        <>
                          , <b className="neg">{inr(need30 + overdueAmt - cash)} more</b> than your bank balance today.
                        </>
                      )
                    ) : (
                      "."
                    )}
                  </>
                ) : (
                  <>Nothing is due in the next {days} days. Enjoy the quiet.</>
                )
              ) : null
            }
            facts={[
              nextUp && { label: "Next up", value: `${nextUp.description} · ${fmtDate(nextUp.due_date, true)}` },
              heaviest && { label: "Biggest share", value: `${heaviest.label} · ${inr(heaviest.value)}` },
            ]}
          />
        );
      })()}
      <div className="grid g-4">
        <StatTile breakdown={listBd("Overdue", ((xs: Obligation[]) => xs.map((o) => ({ label: o.description, amount: o.amount, note: `${fmtDate(o.due_date, true)}${o.estimated ? " · estimate" : ""}` })))(overdue), overdue.reduce((s, o) => s + o.amount, 0), "Mark paid, Skip or Not this payment to clear.")} icon={AlertOctagon} tone={overdue.length ? "neg" : "teal"} label="Overdue" value={<span className={overdue.length ? "neg" : ""}>{inr(overdue.reduce((s, o) => s + o.amount, 0))}</span>} sub={`${overdue.length} item(s)`} />
        <StatTile breakdown={listBd("Due in 30 days", ((xs: Obligation[]) => xs.map((o) => ({ label: o.description, amount: o.amount, note: `${fmtDate(o.due_date, true)}${o.estimated ? " · estimate" : ""}` })))(next30), next30.reduce((s, o) => s + o.amount, 0))} icon={CalendarClock} tone="ochre" label="Due in 30 days" value={inr(next30.reduce((s, o) => s + o.amount, 0))} sub={`${next30.length} item(s)`} />
        <StatTile breakdown={listBd(`Due in ${days} days`, ((xs: Obligation[]) => xs.map((o) => ({ label: o.description, amount: o.amount, note: `${fmtDate(o.due_date, true)}${o.estimated ? " · estimate" : ""}` })))(unpaid), unpaid.reduce((s, o) => s + o.amount, 0), "Includes overdue items.")} icon={CalendarRange} tone="ink" label={`Due in ${days} days`} value={inr(unpaid.reduce((s, o) => s + o.amount, 0))} sub={`${unpaid.length} unpaid item(s)`} />
        <StatTile breakdown={listBd("Estimated items", ((xs: Obligation[]) => xs.map((o) => ({ label: o.description, amount: o.amount, note: `${fmtDate(o.due_date, true)}${o.estimated ? " · estimate" : ""}` })))(unpaid.filter((o) => o.estimated || !o.confirmed)), undefined, "Confirm the amount or schedule to make these exact.")} icon={CircleHelp} tone="olive" label="Estimated items" value={String(unpaid.filter((o) => o.estimated || !o.confirmed).length)} sub="Amount or schedule not confirmed" />
      </div>
      <div className="grid g-main section">
        <ChartCard title="Cash Needed by Month" subtitle={`Unpaid obligations in the next ${days} days, by type`}>
          <StackedBarChart rows={byMonth.rows} series={byMonth.series} colorFor={kindColor} loading={obs.loading} height={240} emptyTitle="Nothing due in this window" />
        </ChartCard>
        <ChartCard title="Mix by Type" subtitle="Where the upcoming money goes">
          <DonutChart data={byKind} colorFor={kindColor} centerLabel={`Next ${days} days`} height={170} emptyTitle="Nothing due" />
        </ChartCard>
      </div>
      <div className="section">
        <Tabs
          tabs={[
            { value: "list", label: "Schedule" },
            { value: "calendar", label: "Calendar" },
            { value: "recurring", label: "Recurring obligations" },
          ]}
          value={view}
          onChange={setView}
        />
        {view !== "recurring" && (
          <div className="flex wrap" style={{ marginBottom: 14 }}>
            <Segmented options={[{ value: 30, label: "30 days" }, { value: 60, label: "60 days" }, { value: 90, label: "90 days" }, { value: 180, label: "6 months" }]} value={days} onChange={(v) => setDays(Number(v))} />
            <select className="select" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Obligation type">
              <option value="">All types</option>
              {kinds.map((k) => <option key={k}>{k}</option>)}
            </select>
          </div>
        )}
        {view === "list" && (
          <section className="card">
            <ObligationTable items={inWindow} loading={obs.loading} />
          </section>
        )}
        {view === "calendar" && <Calendar items={(obs.data ?? []).filter((o) => !kind || o.kind === kind)} />}
        {view === "recurring" && (
          <ChartCard title="Recurring obligations" subtitle="Rent, LIC, school fees, subscriptions and other confirmed bills">
            <DataTable
              rows={recurring.data}
              loading={recurring.loading}
              empty={<EmptyState title="No recurring obligations" compact action={<button className="btn sm" onClick={() => ed.create()}>Add one</button>} />}
              columns={[
                { key: "name", header: "Description", render: (r) => <span className="cell-main">{String(r.name)}</span> },
                { key: "kind", header: "Kind", render: (r) => (r.kind === "lic" ? "LIC" : titleCase(String(r.kind))) },
                { key: "amount", header: "Amount", align: "right", render: (r) => inr(Number(r.amount)) },
                { key: "frequency", header: "Frequency", render: (r) => titleCase(String(r.frequency)) },
                { key: "next_due_date", header: "Next due", render: (r) => fmtDate(String(r.next_due_date)) },
                { key: "flags", header: "Schedule", sortable: false, render: (r) => <div className="flex" style={{ gap: 4 }}>{r.confirmed ? <StatusBadge label="Confirmed" tone="info" /> : <StatusBadge label="Unconfirmed" tone="warning" />}{!!r.is_estimate && <StatusBadge label="Estimate" tone="warning" />}{!r.active && <StatusBadge label="Inactive" tone="" />}</div> },
                { key: "actions", header: "", align: "right", render: (r) => <RowActions onEdit={() => ed.edit(r)} onDelete={() => ed.remove(r)} /> },
              ]}
            />
          </ChartCard>
        )}
      </div>
      <div className="section">
        <Alert tone="info">A payment you already recorded (by hand, from a statement or from Gmail) counts as paid when its type and amount match, dated in the due month or within a week: it shows as "Matched". If it was something else, press Not this payment. A SIP date that has passed stays listed until you Mark paid or Skip. Loan EMIs are marked paid from the Loans page so outstanding principal stays correct. Credit card EMIs are paid with the card bill: marking that bill paid lets you mark its EMIs and the friends who repay them in one go.</Alert>
      </div>
      {ed.element}
    </>
  );
}

function Calendar({ items }: { items: Obligation[] }) {
  const [month, setMonth] = useState(monthKey());
  const [y, m] = month.split("-").map(Number);
  const first = new Date(y, m - 1, 1);
  const startDow = (first.getDay() + 6) % 7; // Monday first
  const daysIn = new Date(y, m, 0).getDate();
  const cells: (number | null)[] = [...Array(startDow).fill(null), ...Array.from({ length: daysIn }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const byDay = new Map<number, Obligation[]>();
  items.forEach((o) => {
    if (o.due_date.startsWith(month)) {
      const d = Number(o.due_date.slice(8, 10));
      byDay.set(d, [...(byDay.get(d) ?? []), o]);
    }
  });
  const today = new Date();
  const isToday = (d: number) => today.getFullYear() === y && today.getMonth() + 1 === m && today.getDate() === d;
  const cls = (o: Obligation) => (o.status === "paid" ? "paid" : o.status === "overdue" ? "overdue" : o.source === "loan" ? "loan" : o.source === "insurance" ? "insurance" : "");
  return (
    <section className="card card-pad">
      <div className="flex between" style={{ marginBottom: 12 }}>
        <button className="btn sm" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
        <strong key={month} className="serif month-flip" style={{ fontSize: 17 }}>{fmtMonth(month, true)}</strong>
        <button className="btn sm" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month">›</button>
      </div>
      <div className="table-wrap">
        <div className="cal-grid" style={{ minWidth: 560 }}>
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div className="cal-head" key={d}>{d}</div>)}
          {cells.map((d, i) => (
            <div key={i} className={`cal-cell ${d ? "" : "out"} ${d && isToday(d) ? "today" : ""}`}>
              {d && <div className="cal-day">{d}</div>}
              {d && (byDay.get(d) ?? []).map((o) => (
                <div key={`${o.source}-${o.source_id}`} className={`cal-item ${cls(o)}`} title={`${o.description} · ${inr(o.amount)} · ${o.status}`}>
                  {inr(o.amount)} {o.description}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      <p className="muted small" style={{ marginBottom: 0 }}>Schedules are generated up to about 100 days ahead.</p>
    </section>
  );
}
