"use client";
/**
 * v29.29: money with people, in one place. One line per person: what they owe you
 * now, or what you owe them now. Future EMIs are shown apart. Money is marked once,
 * here, and Kosh works out which EMI or balance it settles.
 */
import { ArrowDownLeft, ArrowUpRight, ChevronDown, Plus, Undo2, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { DataTable } from "@/components/DataTable";
import { useNameMap } from "@/components/domain";
import { Modal, useResourceEditor } from "@/components/forms";
import { Insight } from "@/components/Insight";
import { RowActions } from "@/components/RowActions";
import { toast } from "@/components/Toast";
import { ChartCard, EmptyState, ErrorState, LoadingState, PageHeader, StatusBadge, Tabs, useTab } from "@/components/ui";
import { mutate, useApi } from "@/lib/api";
import { fmtDate, fmtMonth, inr, titleCase, todayISO } from "@/lib/format";
import type { Row } from "@/lib/types";

type Line = { kind: "emi" | "card" | "monthly" | "before"; label: string; amount: number; due_date: string | null; late: boolean };
type PersonNow = {
  id: number; name: string; relationship_label: string | null; now: number; lines: Line[]; late: boolean;
  later: number; later_emis: number; later_items: { label: string; amount: number; emis: number; monthly: number | null }[];
  auto_net: boolean; has_monthly: boolean; set_off: { settled: boolean; settlement_id: number | null; settled_on: string | null };
};
type Hub = { month: string; people: PersonNow[]; totals: { owed_to_you: number; you_owe: number; later: number; late: number } };

const KIND_LABEL: Record<string, string> = { lent: "You gave", borrowed: "You took", settlement_received: "They paid you", settlement_paid: "You paid them", offset: "Set off" };
const TABS = ["people", "history", "monthly"] as const;

export default function PeoplePage() {
  const { data, error, loading, reload } = useApi<Hub>("/api/people-now");
  const [tab, setTab] = useTab(TABS);
  const pEd = useResourceEditor("people");
  const eEd = useResourceEditor("person-entries", (e) => `${KIND_LABEL[String(e.kind)]} ${inr(Number(e.amount))}`);
  const raw = useApi<Row[]>("/api/people").data;
  const [money, setMoney] = useState<{ p: PersonNow; dir: "in" | "out" } | null>(null);
  const t = data?.totals;
  const active = (data?.people ?? []).filter((p) => Math.abs(p.now) >= 0.5 || p.later >= 0.5);
  const square = (data?.people ?? []).filter((p) => !active.includes(p));
  const tools = (p: PersonNow) => {
    const r = (raw ?? []).find((x) => x.id === p.id);
    return r ? <RowActions onEdit={() => pEd.edit(r)} onDelete={() => pEd.remove(r)} /> : null;
  };
  return (
    <>
      <PageHeader
        title="People"
        description="Who owes you now, and whom you owe. Mark money once, here."
        actions={
          <>
            <button className="btn" onClick={() => pEd.create()}><Plus size={15} /> Add person</button>
            <button className="btn primary" onClick={() => eEd.create({ kind: "lent" })}><Plus size={15} /> Gave or took money</button>
          </>
        }
      />
      {error && !data && <ErrorState message={error} onRetry={reload} />}
      {loading && !data && <LoadingState height={320} />}
      {t && (
        <Insight
          tone={t.late ? "warn" : "teal"}
          headline={t.owed_to_you < 1 && t.you_owe < 1 ? <>Nobody owes you now, and you owe nobody.</> : (
            <>People owe you <b className="pos">{inr(t.owed_to_you)}</b> now, and you owe <b className="neg">{inr(t.you_owe)}</b>.{t.late > 0 && <> <span className="neg">{t.late === 1 ? "One person is" : `${t.late} people are`} late.</span></>}</>
          )}
          facts={[t.later > 0 && { label: "EMIs they will pay later", value: inr(t.later) }]}
        />
      )}
      <Tabs tabs={[{ value: "people", label: "People" }, { value: "history", label: "History" }, { value: "monthly", label: "Monthly amounts" }]} value={tab} onChange={setTab} />
      {tab === "people" && data && (
        <>
          {!data.people.length && <div className="card"><EmptyState icon={Users} title="No people yet" description="Add the people you lend to or borrow from." action={<button className="btn sm primary" onClick={() => pEd.create()}>Add person</button>} /></div>}
          <div className="people-grid">
            {active.map((p) => <PersonCard key={p.id} p={p} month={data.month} tools={tools(p)} onMoney={(dir) => setMoney({ p, dir })} />)}
          </div>
          {square.length > 0 && (
            <section className="card people-square section">
              <div className="bill-head"><span>All square</span></div>
              <ul>{square.map((p) => (
                <li key={p.id}><b>{p.name}</b><button className="btn sm" onClick={() => setMoney({ p, dir: "in" })}>Paid me</button><button className="btn sm" onClick={() => setMoney({ p, dir: "out" })}>I paid</button>{tools(p)}</li>
              ))}</ul>
            </section>
          )}
        </>
      )}
      {tab === "history" && <History ed={eEd} />}
      {tab === "monthly" && <Monthly />}
      {pEd.element}
      {eEd.element}
      {money && <MoneyDialog {...money} onClose={() => setMoney(null)} />}
    </>
  );
}

function PersonCard({ p, month, tools, onMoney }: { p: PersonNow; month: string; tools: React.ReactNode; onMoney: (dir: "in" | "out") => void }) {
  const [open, setOpen] = useState(false);
  const owes = p.now >= 0.5, iOwe = p.now <= -0.5;
  const name = fmtMonth(month, true).split(" ")[0];
  const autoNet = async (on: boolean) => {
    try {
      await mutate(`/api/people/${p.id}`, "PATCH", { auto_net: on });
      toast(on ? "Dues are now set off by themselves every month" : "You will settle this by hand");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const undo = async () => {
    try {
      await mutate(`/api/netting/settlements/${p.set_off.settlement_id}/undo`, "POST");
      toast(`${name}'s set off is undone`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  return (
    <section className={`card person-card ${owes ? "in" : iOwe ? "out" : ""}`}>
      <div className="pc-top">
        <div><b>{p.name}</b>{p.relationship_label && <small>{p.relationship_label}</small>}</div>
        {p.late && <StatusBadge label="Late" tone="warning" />}{tools}
      </div>
      <div className="pc-now">
        <small>{owes ? "Owes you now" : iOwe ? "You owe now" : "Nothing to pay now"}</small>
        <b className={`num ${owes ? "pos" : iOwe ? "neg" : ""}`}>{inr(Math.abs(p.now))}</b>
        {p.later >= 0.5 && <small>Later: {inr(p.later)}{p.later_emis ? ` in ${p.later_emis} EMI${p.later_emis === 1 ? "" : "s"}` : ""}</small>}
      </div>
      <div className="pc-do">
        <button className={`btn ${owes || !iOwe ? "primary" : ""}`} onClick={() => onMoney("in")}><ArrowDownLeft size={15} /> Paid me</button>
        <button className={`btn ${iOwe ? "primary" : ""}`} onClick={() => onMoney("out")}><ArrowUpRight size={15} /> I paid</button>
      </div>
      <button type="button" className="pc-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide details" : "What is this made of?"}<ChevronDown size={16} className={open ? "up" : ""} aria-hidden /></button>
      {open && (
        <div className="pc-body">
          <ul className="stmt-details">
            {p.lines.map((l, i) => (
              <li key={i}><span>{l.label}<small className={l.late ? "neg" : ""}>{l.due_date ? `${l.late ? "was due" : "due"} ${fmtDate(l.due_date, true)}` : l.kind === "before" ? "the balance from earlier" : ""}</small></span><b className={`num ${l.amount < 0 ? "neg" : ""}`}>{l.amount < 0 ? "you owe " : ""}{inr(Math.abs(l.amount))}</b></li>
            ))}
            {p.later_items.map((l, i) => (
              <li key={`l${i}`} className="muted"><span>{l.label}<small>later{l.emis ? `, ${l.emis} EMI${l.emis === 1 ? "" : "s"}${l.monthly ? ` of ${inr(l.monthly)}` : ""}` : ", on a later card bill"}</small></span><b className="num">{inr(l.amount)}</b></li>
            ))}
          </ul>
          {(p.has_monthly || p.auto_net) && (
            <label className="switch"><input type="checkbox" role="switch" checked={p.auto_net} onChange={(e) => autoNet(e.target.checked)} /><i aria-hidden /><span>Set off what we owe each other by itself every month</span></label>
          )}
          {p.set_off.settled && (
            <p className="small">{name}&apos;s dues were set off{p.set_off.settled_on ? ` on ${fmtDate(p.set_off.settled_on, true)}` : ""}. {p.set_off.settlement_id && <button className="link-btn" onClick={undo}><Undo2 size={13} /> Undo</button>}</p>
          )}
        </div>
      )}
    </section>
  );
}

/** The one place money with a person is marked. */
function MoneyDialog({ p, dir, onClose }: { p: PersonNow; dir: "in" | "out"; onClose: () => void }) {
  const first = p.later_items.find((l) => l.monthly)?.monthly;
  const [amount, setAmount] = useState(dir === "in" ? (p.now >= 0.5 ? String(p.now) : first ? String(first) : "") : p.now <= -0.5 ? String(-p.now) : "");
  const [on, setOn] = useState(todayISO());
  const [acct, setAcct] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const banks = (useApi<Row[]>("/api/accounts").data ?? []).filter((a) => !a.archived && ["savings", "current", "cash", "wallet"].includes(String(a.kind)));
  const saved = typeof window === "undefined" ? "" : window.localStorage.getItem("kosh.receiveAccount") ?? "";
  const usual = banks.find((b) => b.kind === "savings" && !b.is_emergency_fund) ?? banks[0];
  const account = acct ?? (banks.some((b) => String(b.id) === saved) ? saved : usual ? String(usual.id) : "");
  const submit = async () => {
    if (!(Number(amount) > 0)) return setErr("Type the amount");
    setBusy(true);
    try {
      const r = await mutate<{ settled: string[] }>(`/api/people/${p.id}/money`, "POST", { direction: dir, amount: Number(amount), on, account_id: account ? Number(account) : null });
      if (account) window.localStorage.setItem("kosh.receiveAccount", account);
      toast(`Saved. This settled ${r.settled.join(", ")}`);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title={dir === "in" ? `${p.name} paid you` : `You paid ${p.name}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={submit}>{busy ? "Saving…" : dir === "in" ? "Received" : "Paid"}</button></>}>
      <div className="form-grid">
        <div className="field"><label htmlFor="pm-amt">Amount (₹)</label><input id="pm-amt" className="input" type="number" inputMode="decimal" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        <div className="field"><label htmlFor="pm-on">Date</label><input id="pm-on" className="input" type="date" value={on} onChange={(e) => setOn(e.target.value)} /></div>
        <div className="field"><label htmlFor="pm-acct">{dir === "in" ? "Came into" : "Went from"}</label>
          <select id="pm-acct" className="input" value={account} onChange={(e) => setAcct(e.target.value)}>
            {banks.map((a) => <option key={String(a.id)} value={String(a.id)}>{String(a.name)}</option>)}
            <option value="">Cash, or a bank not in Kosh</option>
          </select>
        </div>
      </div>
      <p className="muted small" style={{ marginBottom: 0 }}>{dir === "in" ? "Kosh closes their oldest EMI first, then the rest of what they owe." : "Kosh takes this off what you owe. Anything more becomes money they owe you."}</p>
      {err && <div className="field-error mt-1">{err}</div>}
    </Modal>
  );
}

function History({ ed }: { ed: ReturnType<typeof useResourceEditor> }) {
  const entries = useApi<Row[]>("/api/person-entries");
  const names = useNameMap("/api/people");
  const loans = useNameMap("/api/loans");
  const [person, setPerson] = useState("");
  const rows = useMemo(() => (entries.data ?? []).filter((e) => !person || String(e.person_id) === person), [entries.data, person]);
  return (
    <section className="card">
      <div className="filter-bar">
        <select className="select" value={person} onChange={(e) => setPerson(e.target.value)} aria-label="Person">
          <option value="">Everyone</option>
          {Array.from(names.entries()).map(([id, n]) => <option key={id} value={id}>{n}</option>)}
        </select>
      </div>
      <DataTable
        rows={rows}
        loading={entries.loading}
        initialSort={{ key: "entry_date", dir: "desc" }}
        empty={<EmptyState title="Nothing yet" compact />}
        columns={[
          { key: "entry_date", header: "Date", render: (e) => fmtDate(String(e.entry_date)) },
          { key: "person_id", header: "Person", render: (e) => names.get(Number(e.person_id)) ?? "—" },
          { key: "kind", header: "What", render: (e) => <StatusBadge label={KIND_LABEL[String(e.kind)]} tone={e.kind === "lent" || e.kind === "settlement_paid" ? "info" : e.kind === "offset" ? "" : "gold"} /> },
          { key: "description", header: "For", render: (e) => <div><div>{String(e.description ?? "—")}</div>{e.loan_id ? <div className="cell-sub">EMI, {loans.get(Number(e.loan_id)) ?? "loan"}</div> : null}</div> },
          { key: "amount", header: "Amount", align: "right", render: (e) => inr(Number(e.amount), { decimals: true }) },
          { key: "actions", header: "", align: "right", render: (e) => <RowActions onEdit={() => ed.edit(e)} onDelete={() => ed.remove(e)} /> },
        ]}
      />
    </section>
  );
}

/** Chits, rent and repayment plans: the amounts that come every month. */
function Monthly() {
  const items = useApi<Row[]>("/api/person-commitments");
  const plans = useApi<Row[]>("/api/repayment-plans");
  const names = useNameMap("/api/people");
  const cEd = useResourceEditor("person-commitments", (r) => String(r.name));
  const rEd = useResourceEditor("repayment-plans", () => "Repayment plan");
  return (
    <>
      <ChartCard title="Every month with people" subtitle="Chits, rent and other set amounts. RDs paid through someone, and EMIs taken for someone, are added by themselves." action={<button className="btn sm" onClick={() => cEd.create()}><Plus size={13} /> Add</button>}>
        <DataTable
          rows={items.data}
          loading={items.loading}
          empty={<EmptyState title="No monthly amounts" compact />}
          columns={[
            { key: "person_id", header: "Person", render: (r) => names.get(Number(r.person_id)) ?? "—" },
            { key: "name", header: "For", render: (r) => <div><div className="cell-main">{String(r.name)}</div><div className="cell-sub">{titleCase(String(r.category))}, day {String(r.day_of_month)}</div></div> },
            { key: "direction", header: "Who pays", render: (r) => (r.direction === "i_owe" ? "You pay them" : "They pay you") },
            { key: "amount", header: "Each month", align: "right", render: (r) => inr(Number(r.amount)) },
            { key: "active", header: "Status", render: (r) => (r.active ? <StatusBadge status="active" /> : <StatusBadge label="Stopped" tone="" />) },
            { key: "actions", header: "", align: "right", render: (r) => <RowActions onEdit={() => cEd.edit(r)} onDelete={() => cEd.remove(r)} /> },
          ]}
        />
      </ChartCard>
      <div className="section">
        <ChartCard title="Paying back in parts" subtitle="Plans where you pay appear in Upcoming bills" action={<button className="btn sm" onClick={() => rEd.create()}><Plus size={13} /> Add</button>}>
          <DataTable
            rows={plans.data}
            loading={plans.loading}
            empty={<EmptyState title="No plans" compact />}
            columns={[
              { key: "person_id", header: "Person", render: (r) => names.get(Number(r.person_id)) ?? "—" },
              { key: "direction", header: "Who pays", render: (r) => (r.direction === "pay" ? "You pay them" : "They pay you") },
              { key: "instalment_amount", header: "Each time", align: "right", render: (r) => inr(Number(r.instalment_amount)) },
              { key: "frequency", header: "How often", render: (r) => titleCase(String(r.frequency)) },
              { key: "next_due_date", header: "Next", render: (r) => fmtDate(r.next_due_date as string | null) },
              { key: "actions", header: "", align: "right", render: (r) => <RowActions onEdit={() => rEd.edit(r)} onDelete={() => rEd.remove(r)} /> },
            ]}
          />
        </ChartCard>
      </div>
      {cEd.element}
      {rEd.element}
    </>
  );
}
