"use client";
import { calcBd, listBd } from "@/lib/breakdowns";
import { useReceiveAccount } from "@/components/ReceiveAccount";
import { ArrowDownLeft, ArrowUpRight, HandCoins, Plus, Scale, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { DataTable } from "@/components/DataTable";
import { NettingPanel } from "@/components/NettingPanel";
import { useNameMap } from "@/components/domain";
import { ConfirmationDialog, useResourceEditor } from "@/components/forms";
import { toast } from "@/components/Toast";
import { RowActions } from "@/components/RowActions";
import { ChartCard, CurrencyDisplay, EmptyState, PageHeader, StatusBadge, Tabs } from "@/components/ui";
import { DivergingBars, Ring, StatTile, ViewToggle, useViewMode } from "@/components/visuals";
import { mutate, useApi } from "@/lib/api";
import { fmtDate, inr, titleCase } from "@/lib/format";
import type { FriendEmi, PersonBalance, Row } from "@/lib/types";

const KIND_LABEL: Record<string, string> = {
  lent: "Lent",
  borrowed: "Borrowed",
  settlement_received: "Settlement received",
  settlement_paid: "Settlement paid",
  offset: "Offset",
};

import { Insight, joinList } from "@/components/Insight";

export default function PeoplePage() {
  const bal = useApi<PersonBalance[]>("/api/analytics/people");
  const people = useApi<Row[]>("/api/people");
  const entries = useApi<Row[]>("/api/person-entries");
  const plans = useApi<Row[]>("/api/repayment-plans");
  const friendEmis = useApi<FriendEmi[]>("/api/analytics/friend-emis");
  const loanNames = useNameMap("/api/loans");
  const [receiving, setReceiving] = useState<FriendEmi | null>(null);
  const recvAcct = useReceiveAccount();
  const names = useNameMap("/api/people");
  const pEd = useResourceEditor("people");
  const eEd = useResourceEditor("person-entries", (e) => `${KIND_LABEL[String(e.kind)]} ${inr(Number(e.amount))}`);
  const rEd = useResourceEditor("repayment-plans", () => "Repayment plan");
  const [tab, setTab] = useState<"balances" | "netting" | "ledger" | "plans">("balances");
  const [person, setPerson] = useState("");

  const recv = (bal.data ?? []).reduce((s, p) => s + p.receivable, 0);
  const pay = (bal.data ?? []).reduce((s, p) => s + p.payable, 0);
  const ledger = useMemo(() => (entries.data ?? []).filter((e) => !person || String(e.person_id) === person), [entries.data, person]);
  const rawPerson = (id: number) => (people.data ?? []).find((p) => p.id === id);
  const [emiView, setEmiView] = useViewMode("friend-emis");
  const fe = friendEmis.data ?? [];
  const feLeft = fe.reduce((s, f) => s + f.remaining, 0);
  const feOverdue = fe.filter((f) => f.overdue).length;
  const netRows = useMemo(
    () =>
      (bal.data ?? [])
        .filter((p) => !p.archived && (Math.abs(p.net) >= 0.5 || p.lent + p.borrowed > 0))
        .sort((a, b) => b.net - a.net)
        .map((p) => ({ key: p.id, label: p.name, value: p.net, sub: p.relationship_label ?? undefined })),
    [bal.data],
  );

  return (
    <>
      <PageHeader
        title="People & Settlements"
        description="Money lent and borrowed. Settlements reduce what is owed; offsets cancel amounts you owe each other. Only net positive balances count as receivables."
        actions={
          <>
            <button className="btn" onClick={() => pEd.create()}><Plus size={15} /> Add person</button>
            <button className="btn" onClick={() => eEd.create({ kind: "lent" })}><Plus size={15} /> They owe me</button>
            <button className="btn primary" onClick={() => eEd.create({ kind: "borrowed" })}><Plus size={15} /> I owe someone</button>
          </>
        }
      />
      <Insight
        loading={bal.loading && !bal.data}
        icon={Scale}
        tone={feOverdue ? "warn" : recv - pay >= 0 ? "teal" : "neg"}
        headline={
          netRows.length ? (
            <>
              {recv - pay >= 0 ? (
                <>
                  On balance, people owe you <b className="pos">{inr(recv - pay)}</b>
                </>
              ) : (
                <>
                  On balance, you owe <b className="neg">{inr(pay - recv)}</b>
                </>
              )}
              {netRows[0] && netRows[0].value > 0.5 && (
                <>
                  ; the biggest is <b>{netRows[0].label}</b> at {inr(netRows[0].value)}
                </>
              )}
              .
              {feOverdue > 0 && (
                <>
                  {" "}
                  <span className="neg">
                    {feOverdue === 1 ? "One friend's EMI share is" : `${feOverdue} friends' EMI shares are`} overdue
                    {fe.filter((f) => f.overdue).length ? ` (${joinList(Array.from(new Set(fe.filter((f) => f.overdue).map((f) => f.person_name ?? "a friend"))).slice(0, 2))})` : ""}.
                  </span>
                </>
              )}
            </>
          ) : bal.data ? (
            <>Nobody owes you and you owe nobody. All square.</>
          ) : null
        }
        facts={[
          recv > 0 && { label: "Owed to you", value: inr(recv), tone: "pos" },
          pay > 0 && { label: "You owe", value: inr(pay), tone: "neg" },
          feLeft > 0 && { label: "Friends' EMIs to collect", value: inr(feLeft) },
        ]}
      />
      <div className="grid g-4">
        <StatTile breakdown={listBd("Owed to you", (bal.data ?? []).filter((p) => p.receivable > 0).map((p) => ({ label: p.name, amount: p.receivable, note: p.lent_via_loans ? `${inr(p.lent_via_loans)} via loans` : undefined })), recv, "Lent − received back − offsets, per person.")} icon={ArrowDownLeft} tone="teal" label="Owed to you" value={inr(recv)} sub="Counted as an asset" />
        <StatTile breakdown={listBd("You owe", (bal.data ?? []).filter((p) => p.payable > 0).map((p) => ({ label: p.name, amount: p.payable })), pay)} icon={ArrowUpRight} tone="neg" label="You owe" value={inr(pay)} sub="Counted as a liability" />
        <StatTile breakdown={calcBd("Net position", [{ label: "Owed to you", value: recv, op: "" }, { label: "You owe", value: pay, op: "−" }], { label: "Net", value: recv - pay })} icon={Scale} tone={recv - pay >= 0 ? "olive" : "neg"} label="Net position" value={<CurrencyDisplay value={recv - pay} signed colored />} sub={`${(people.data ?? []).filter((p) => !p.archived).length} people · ${(plans.data ?? []).filter((p) => p.active).length} active repayment plan(s)`} />
        <StatTile breakdown={listBd("Friends' EMIs to collect", fe.map((f) => ({ label: f.person_name ?? f.loan_name, amount: f.remaining, note: `${f.loan_name} · ${f.instalments_pending} left${f.overdue ? " · overdue" : ""}` })), feLeft)} icon={HandCoins} tone={feOverdue ? "warn" : "ochre"} label="Friends' EMIs to collect" value={inr(feLeft)} sub={fe.length ? `${fe.length} EMI(s)${feOverdue ? ` · ${feOverdue} overdue` : ""}` : "None linked"} />
      </div>
      {netRows.length > 0 && (
        <div className="section">
          <ChartCard title="Who Owes Whom" subtitle="Net balance per person after settlements and offsets">
            <DivergingBars rows={netRows} posLabel="Owes you" negLabel="You owe" />
          </ChartCard>
        </div>
      )}
      <div className="section">
        <Tabs
          tabs={[
            { value: "balances", label: "Person-wise balances" },
            { value: "netting", label: "Monthly netting" },
            { value: "ledger", label: "Ledger" },
            { value: "plans", label: "Repayment plans" },
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === "balances" && !!fe.length && (
          <div style={{ marginBottom: 16 }}><ChartCard title="EMIs friends repay you" subtitle="Loans and card EMIs you took for someone. Each instalment is due on or before the EMI / card due date." action={<ViewToggle value={emiView} onChange={setEmiView} />}>
            {emiView === "visual" ? (
              <div className="tile-grid">
                {fe.map((f) => {
                  const done = f.instalments_total ? (f.instalments_received / f.instalments_total) * 100 : null;
                  return (
                    <div key={f.loan_id} className={`tile ${f.overdue ? "t-warn" : "t-teal"}`}>
                      <div className="tile-head">
                        <Ring value={done} tone={f.overdue ? "warn" : "teal"} size={58} stroke={6} label={`${f.person_name} instalments received`} center={`${f.instalments_received}/${f.instalments_total}`} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="tile-title">{f.person_name ?? "—"}</div>
                          <div className="tile-sub">{f.loan_name}{f.card_name ? ` · EMI on ${f.card_name}` : ""}</div>
                        </div>
                      </div>
                      <div className="tile-figs">
                        <div className="tile-fig big"><span>Still owes</span><strong>{inr(f.remaining)}</strong></div>
                        <div className="tile-fig"><span>Per month</span><strong>{inr(f.monthly_share)}</strong></div>
                      </div>
                      <div className="tile-foot">
                        {f.next_due_date ? (
                          <>
                            <span>Next by <strong className={f.overdue ? "neg" : ""}>{fmtDate(f.next_due_date)}</strong>{f.overdue ? " · overdue" : ""}</span>
                            <button className="btn sm" onClick={() => setReceiving(f)}><HandCoins size={13} /> Received</button>
                          </>
                        ) : (
                          <StatusBadge label="All received" tone="positive" />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
            <DataTable
              rows={fe.map((f) => ({ ...f, id: f.loan_id }))}
              initialSort={{ key: "next_due_date", dir: "asc" }}
              columns={[
                { key: "person_name", header: "Person", render: (f) => <span className="cell-main">{f.person_name ?? "—"}</span> },
                { key: "loan_name", header: "For", render: (f) => <div><div>{f.loan_name}</div><div className="cell-sub">{f.card_name ? `EMI on ${f.card_name}` : ""}</div></div> },
                { key: "monthly_share", header: "Per month", align: "right", render: (f) => inr(f.monthly_share) },
                { key: "instalments_received", header: "Received", align: "right", render: (f) => `${f.instalments_received} of ${f.instalments_total}` },
                { key: "remaining", header: "Still owes", align: "right", render: (f) => <strong className="num">{inr(f.remaining)}</strong> },
                { key: "next_due_date", header: "Next due", render: (f) => (f.next_due_date ? <span className={f.overdue ? "neg" : ""}>{fmtDate(f.next_due_date)}</span> : <StatusBadge label="All received" tone="positive" />) },
                {
                  key: "actions",
                  header: "",
                  align: "right",
                  sortable: false,
                  render: (f) => (f.next_due_date ? <button className="btn sm" onClick={() => setReceiving(f)}><HandCoins size={13} /> Mark received</button> : null),
                },
              ]}
            />
            )}
          </ChartCard></div>
        )}
        {tab === "balances" && (
          <section className="card">
            <DataTable
              rows={bal.data}
              loading={bal.loading}
              empty={<EmptyState icon={Users} title="No people yet" description="Add the people you lend to or borrow from." action={<button className="btn sm primary" onClick={() => pEd.create()}>Add person</button>} />}
              columns={[
                { key: "name", header: "Person", render: (p) => <div><div className="cell-main">{p.name}</div><div className="cell-sub">{p.relationship_label ?? ""}</div></div> },
                { key: "lent", header: "Lent", align: "right", render: (p) => <div><div>{inr(p.lent)}</div>{p.lent_via_loans > 0 && <div className="cell-sub">{inr(p.lent_via_loans)} via EMIs</div>}</div> },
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
                { key: "description", header: "Description", render: (e) => <div><div>{String(e.description ?? "—")}</div>{e.loan_id ? <div className="cell-sub">EMI repayment · {loanNames.get(Number(e.loan_id)) ?? "loan"}</div> : null}</div> },
                { key: "amount", header: "Amount", align: "right", render: (e) => inr(Number(e.amount), { decimals: true }) },
                { key: "actions", header: "", align: "right", render: (e) => <RowActions onEdit={() => eEd.edit(e)} onDelete={() => eEd.remove(e)} /> },
              ]}
            />
          </section>
        )}
        {tab === "netting" && <NettingPanel />}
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
      {receiving && (
        <ConfirmationDialog
          title={`${receiving.person_name} paid you?`}
          confirmLabel="Mark received"
          message={
            <>
              Records <strong>{inr(receiving.monthly_share)}</strong> from {receiving.person_name} for the <strong>{receiving.loan_name}</strong> EMI due {fmtDate(receiving.next_due_date)}, dated today. To undo, delete the entry in the Ledger tab.
              {recvAcct.element}
            </>
          }
          onConfirm={async () => {
            await mutate(`/api/loans/${receiving.loan_id}/friend-paid`, "POST", { due_date: receiving.next_due_date, account_id: recvAcct.accountId });
            recvAcct.remember();
            toast("Repayment recorded");
          }}
          onClose={() => setReceiving(null)}
        />
      )}
      {rEd.element}
    </>
  );
}
