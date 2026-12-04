"use client";
import { Plus, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { DataTable } from "@/components/DataTable";
import { useNameMap } from "@/components/domain";
import { useResourceEditor } from "@/components/forms";
import { RowActions } from "@/components/RowActions";
import { ChartCard, CurrencyDisplay, EmptyState, MiniKPI, PageHeader, StatusBadge, Tabs } from "@/components/ui";
import { useApi } from "@/lib/api";
import { fmtDate, inr, titleCase } from "@/lib/format";
import type { PersonBalance, Row } from "@/lib/types";

const KIND_LABEL: Record<string, string> = {
  lent: "Lent",
  borrowed: "Borrowed",
  settlement_received: "Settlement received",
  settlement_paid: "Settlement paid",
  offset: "Offset",
};

export default function PeoplePage() {
  const bal = useApi<PersonBalance[]>("/api/analytics/people");
  const people = useApi<Row[]>("/api/people");
  const entries = useApi<Row[]>("/api/person-entries");
  const plans = useApi<Row[]>("/api/repayment-plans");
  const names = useNameMap("/api/people");
  const pEd = useResourceEditor("people");
  const eEd = useResourceEditor("person-entries", (e) => `${KIND_LABEL[String(e.kind)]} ${inr(Number(e.amount))}`);
  const rEd = useResourceEditor("repayment-plans", () => "Repayment plan");
  const [tab, setTab] = useState<"balances" | "ledger" | "plans">("balances");
  const [person, setPerson] = useState("");

  const recv = (bal.data ?? []).reduce((s, p) => s + p.receivable, 0);
  const pay = (bal.data ?? []).reduce((s, p) => s + p.payable, 0);
  const ledger = useMemo(() => (entries.data ?? []).filter((e) => !person || String(e.person_id) === person), [entries.data, person]);
  const rawPerson = (id: number) => (people.data ?? []).find((p) => p.id === id);

  return (
    <>
      <PageHeader
        title="People & Settlements"
        description="Money lent and borrowed. Settlements reduce what is owed; offsets cancel amounts you owe each other. Only net positive balances count as receivables."
        actions={
          <>
            <button className="btn" onClick={() => pEd.create()}><Plus size={15} /> Add person</button>
            <button className="btn primary" onClick={() => eEd.create()}><Plus size={15} /> Record entry</button>
          </>
        }
      />
      <div className="grid g-4">
        <MiniKPI label="Owed to you" value={<span className="pos">{inr(recv)}</span>} sub="Counted as an asset" />
        <MiniKPI label="You owe" value={<span className="neg">{inr(pay)}</span>} sub="Counted as a liability" />
        <MiniKPI label="Net position" value={<CurrencyDisplay value={recv - pay} signed colored />} />
        <MiniKPI label="People" value={String((people.data ?? []).filter((p) => !p.archived).length)} sub={`${(plans.data ?? []).filter((p) => p.active).length} active repayment plan(s)`} />
      </div>
      <div className="section">
        <Tabs
          tabs={[
            { value: "balances", label: "Person-wise balances" },
            { value: "ledger", label: "Ledger" },
            { value: "plans", label: "Repayment plans" },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === "balances" && (
          <section className="card">
            <DataTable
              rows={bal.data}
              loading={bal.loading}
              empty={<EmptyState icon={Users} title="No people yet" description="Add the people you lend to or borrow from." action={<button className="btn sm primary" onClick={() => pEd.create()}>Add person</button>} />}
              columns={[
                { key: "name", header: "Person", render: (p) => <div><div className="cell-main">{p.name}</div><div className="cell-sub">{p.relationship_label ?? ""}</div></div> },
                { key: "lent", header: "Lent", align: "right", render: (p) => inr(p.lent) },
                { key: "settled_received", header: "Received back", align: "right", render: (p) => inr(p.settled_received) },
                { key: "borrowed", header: "Borrowed", align: "right", render: (p) => inr(p.borrowed) },
                { key: "settled_paid", header: "Paid back", align: "right", render: (p) => inr(p.settled_paid) },
                { key: "offset", header: "Offsets", align: "right", render: (p) => inr(p.offset) },
                { key: "net", header: "Net balance", align: "right", render: (p) => <CurrencyDisplay value={p.net} signed colored /> },
                { key: "status", header: "Status", sortable: false, render: (p) => (p.net > 0.5 ? <StatusBadge label="Owes you" tone="positive" /> : p.net < -0.5 ? <StatusBadge label="You owe" tone="negative" /> : <StatusBadge label="Settled" tone="" />) },
                { key: "last_activity", header: "Last activity", render: (p) => fmtDate(p.last_activity, true) },
                {
                  key: "actions",
                  header: "",
                  align: "right",
                  render: (p) => {
                    const r = rawPerson(p.id);
                    return r ? <RowActions extra={<button className="btn sm" onClick={() => eEd.create({ person_id: String(p.id) })}>Entry</button>} onEdit={() => pEd.edit(r)} onDelete={() => pEd.remove(r)} /> : null;
                  },
                },
              ]}
            />
          </section>
        )}
        {tab === "ledger" && (
          <section className="card">
            <div className="filter-bar">
              <select className="select" value={person} onChange={(e) => setPerson(e.target.value)} aria-label="Person">
                <option value="">Everyone</option>
                {Array.from(names.entries()).map(([id, n]) => <option key={id} value={id}>{n}</option>)}
              </select>
            </div>
            <DataTable
              rows={ledger}
              loading={entries.loading}
              initialSort={{ key: "entry_date", dir: "desc" }}
              empty={<EmptyState title="No entries" compact />}
              columns={[
                { key: "entry_date", header: "Date", render: (e) => fmtDate(String(e.entry_date)) },
                { key: "person_id", header: "Person", render: (e) => names.get(Number(e.person_id)) ?? "—" },
                { key: "kind", header: "Type", render: (e) => <StatusBadge label={KIND_LABEL[String(e.kind)]} tone={e.kind === "lent" || e.kind === "settlement_paid" ? "info" : e.kind === "offset" ? "" : "gold"} /> },
                { key: "description", header: "Description", render: (e) => String(e.description ?? "—") },
                { key: "amount", header: "Amount", align: "right", render: (e) => inr(Number(e.amount), { decimals: true }) },
                { key: "actions", header: "", align: "right", render: (e) => <RowActions onEdit={() => eEd.edit(e)} onDelete={() => eEd.remove(e)} /> },
              ]}
            />
          </section>
        )}
        {tab === "plans" && (
          <ChartCard title="Repayment plans" subtitle="Plans where you pay appear in Upcoming Obligations" action={<button className="btn sm" onClick={() => rEd.create()}><Plus size={13} /> Add plan</button>}>
            <DataTable
              rows={plans.data}
              loading={plans.loading}
              empty={<EmptyState title="No repayment plans" compact />}
              columns={[
                { key: "person_id", header: "Person", render: (r) => names.get(Number(r.person_id)) ?? "—" },
                { key: "direction", header: "Direction", render: (r) => (r.direction === "pay" ? "I repay them" : "They repay me") },
                { key: "instalment_amount", header: "Instalment", align: "right", render: (r) => inr(Number(r.instalment_amount)) },
                { key: "frequency", header: "Frequency", render: (r) => titleCase(String(r.frequency)) },
                { key: "next_due_date", header: "Next due", render: (r) => fmtDate(r.next_due_date as string | null) },
                { key: "active", header: "Status", render: (r) => (r.active ? <StatusBadge status="active" /> : <StatusBadge label="Inactive" tone="" />) },
                { key: "actions", header: "", align: "right", render: (r) => <RowActions onEdit={() => rEd.edit(r)} onDelete={() => rEd.remove(r)} /> },
              ]}
            />
          </ChartCard>
        )}
      </div>
      {pEd.element}
      {eEd.element}
      {rEd.element}
    </>
  );
}
