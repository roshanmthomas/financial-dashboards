"use client";
/**
 * v29.29: everything that pays itself, set up once. Each payment says which card
 * or bank it leaves from and whether it is on autopay; Kosh then books it on its
 * date, on that card's bill or out of that bank. Card dates live here too,
 * because they decide which month's salary pays a bill.
 */
import { CreditCard, Plus, Repeat } from "lucide-react";
import { useEffect, useState } from "react";
import { AutoPaid, KeepReady, type KeepReadyRow, type PaidRow } from "@/components/Autopay";
import { Insight } from "@/components/Insight";
import { SalaryCard } from "@/components/SalaryCard";
import { toast } from "@/components/Toast";
import { Modal } from "@/components/forms";
import { ChartCard, ErrorState, LoadingState, More, PageHeader } from "@/components/ui";
import { mutate, useApi } from "@/lib/api";
import { fmtDate, inr } from "@/lib/format";

type Item = { source: string; id: number; group: string; name: string; amount: number; when: string; next_due: string | null; card_id: number | null; account_id: number | null; autopay: boolean; card_allowed: boolean };
type Card = { id: number; name: string; last4: string | null; billing_day: number | null; due_day: number | null; statement_due: number | null };
type Data = { groups: { key: string; label: string; rows: Item[] }[]; cards: Card[]; accounts: { id: number; name: string }[]; keep_ready: KeepReadyRow[]; recent: PaidRow[] };

const fromOf = (r: Item) => (r.card_id ? `c:${r.card_id}` : r.account_id ? `a:${r.account_id}` : "");
const split = (v: string) => ({ card_id: v.startsWith("c:") ? Number(v.slice(2)) : null, account_id: v.startsWith("a:") ? Number(v.slice(2)) : null });

function PaidFrom({ data, cards, value, onChange, label, empty = "Choose card or bank" }: { data: Data; cards: boolean; value: string; onChange: (v: string) => void; label: string; empty?: string }) {
  return (
    <select className="select" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">{empty}</option>
      <optgroup label="Bank">{data.accounts.map((a) => <option key={a.id} value={`a:${a.id}`}>{a.name}</option>)}</optgroup>
      {cards && <optgroup label="Credit card">{data.cards.map((c) => <option key={c.id} value={`c:${c.id}`}>{c.name}{c.last4 ? ` ${c.last4}` : ""}</option>)}</optgroup>}
    </select>
  );
}

export default function AutopayPage() {
  const { data, error, loading, reload } = useApi<Data>("/api/autopay");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async (rows: { r: Item; from: string; on: boolean }[]) => {
    setBusy(true);
    try {
      const res = await mutate<{ booked: { description: string }[] }>("/api/autopay", "PUT", { items: rows.map(({ r, from, on }) => ({ source: r.source, id: r.id, autopay: on, ...split(from) })) });
      toast(res.booked.length ? `Saved. Already due this month and marked paid: ${res.booked.map((b) => b.description).join(", ")}` : "Saved");
    } catch (e) {
      toast((e as Error).message, "error");
      reload();
    } finally {
      setBusy(false);
    }
  };
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (loading && !data) return <LoadingState height={420} />;
  if (!data) return null;
  const all = data.groups.flatMap((g) => g.rows);
  const on = all.filter((r) => r.autopay);
  return (
    <>
      <PageHeader
        title="Autopay"
        description="Say once which card or bank pays each one. On its date Kosh marks it paid by itself."
        actions={<button className="btn primary" onClick={() => setAdding(true)}><Plus size={15} /> Add subscription</button>}
      />
      <Insight
        icon={Repeat}
        headline={on.length
          ? <><b>{on.length} of {all.length}</b> payments are on autopay. You do not have to mark these.</>
          : <>Nothing is on autopay yet. Choose the card or bank for each group below, then switch it on.</>}
      />
      <div className="auto-groups">
        {data.groups.map((g) => <Group key={g.key} g={g} data={data} busy={busy} save={save} onAdd={() => setAdding(true)} />)}
      </div>
      <div className="grid free-grid section"><KeepReady rows={data.keep_ready} /><AutoPaid rows={data.recent} /></div>
      <div className="section"><CardDates cards={data.cards} /></div>
      <More title="Salary: which month it pays for" hint="A salary that arrives late in December pays January's bills"><SalaryCard /></More>
      {adding && <AddSubscription data={data} onClose={() => setAdding(false)} />}
    </>
  );
}

function Group({ g, data, busy, save, onAdd }: { g: Data["groups"][number]; data: Data; busy: boolean; save: (rows: { r: Item; from: string; on: boolean }[]) => void; onAdd: () => void }) {
  const cards = g.rows.length ? g.rows.some((r) => r.card_allowed) : true;
  return (
    <section className="card auto-group">
      <div className="auto-head">
        <h3>{g.label}</h3>
        {g.rows.length > 1 && (
          <PaidFrom data={data} cards={cards} value="" empty="Pay all of these from…" label={`Pay all ${g.label} from`}
            onChange={(v) => v && save(g.rows.map((r) => ({ r, from: v, on: true })))} />
        )}
      </div>
      {g.rows.length === 0 && <p className="muted small" style={{ padding: "0 20px 16px", margin: 0 }}>None yet. <button className="link-btn" onClick={onAdd}>Add a subscription</button> such as Netflix or a phone plan.</p>}
      <ul>
        {g.rows.map((r) => {
          const from = fromOf(r);
          return (
            <li key={`${r.source}-${r.id}`}>
              <span className="auto-name"><b>{r.name}</b><small>{inr(r.amount)}, {r.when.toLowerCase()}{r.next_due ? `. Next ${fmtDate(r.next_due, true)}` : ""}</small></span>
              <PaidFrom data={data} cards={r.card_allowed} value={from} label={`${r.name} is paid from`} onChange={(v) => save([{ r, from: v, on: r.autopay && !!v }])} />
              <label className="switch">
                <input type="checkbox" role="switch" checked={r.autopay} disabled={busy} onChange={(e) => {
                  if (e.target.checked && !from) return toast("First choose the card or bank that pays it", "error");
                  save([{ r, from, on: e.target.checked }]);
                }} />
                <i aria-hidden /><span>{r.autopay ? "Autopay" : "I pay it"}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Statement day and last day to pay, for every card, in one small table. */
function CardDates({ cards }: { cards: Card[] }) {
  return (
    <ChartCard title="Card dates" subtitle="The bill is made on the statement day and paid by the due day. What you swipe after the statement day goes on the next bill. Type the bill amount when it arrives.">
      {cards.length === 0 ? <p className="muted small">No credit cards yet.</p> : (
        <ul className="card-dates">{cards.map((c) => <CardDate key={c.id} c={c} />)}</ul>
      )}
    </ChartCard>
  );
}

function CardDate({ c }: { c: Card }) {
  const [v, setV] = useState({ billing: "", due: "", bill: "" });
  useEffect(() => setV({ billing: String(c.billing_day ?? ""), due: String(c.due_day ?? ""), bill: c.statement_due == null ? "" : String(c.statement_due) }), [c.billing_day, c.due_day, c.statement_due]);
  const changed = v.billing !== String(c.billing_day ?? "") || v.due !== String(c.due_day ?? "") || v.bill !== (c.statement_due == null ? "" : String(c.statement_due));
  const save = async () => {
    try {
      await mutate(`/api/credit-cards/${c.id}`, "PATCH", { billing_day: v.billing ? Number(v.billing) : null, due_day: v.due ? Number(v.due) : null, statement_due: v.bill === "" ? null : Number(v.bill) });
      toast(`${c.name} saved`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const field = (key: "billing" | "due" | "bill", label: string, max?: number) => (
    <label><small>{label}</small><input className="input" type="number" inputMode="decimal" min={key === "bill" ? 0 : 1} max={max} value={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.value })} /></label>
  );
  return (
    <li>
      <span className="auto-name"><b><CreditCard size={15} aria-hidden /> {c.name}</b><small>{c.last4 ? `ending ${c.last4}` : ""}</small></span>
      {field("billing", "Statement day", 31)}{field("due", "Due day", 31)}{field("bill", "This bill (₹)")}
      <button className={`btn sm ${changed ? "primary" : ""}`} disabled={!changed} onClick={save}>{changed ? "Save" : "Saved"}</button>
    </li>
  );
}

/** Name, amount, day, card or bank. Nothing else to fill in. */
function AddSubscription({ data, onClose }: { data: Data; onClose: () => void }) {
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [day, setDay] = useState("");
  const [from, setFrom] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const d = Number(day);
    if (!name.trim()) return setErr("Type the name");
    if (!(Number(amount) > 0)) return setErr("Type the amount");
    if (!(d >= 1 && d <= 31)) return setErr("Type the day of the month, 1 to 31");
    if (!from) return setErr("Choose the card or bank that pays it");
    const now = new Date();
    const on = (y: number, m: number) => new Date(y, m, Math.min(d, new Date(y, m + 1, 0).getDate()));
    let next = on(now.getFullYear(), now.getMonth());
    if (next < new Date(now.getFullYear(), now.getMonth(), now.getDate())) next = on(now.getFullYear(), now.getMonth() + 1);
    const iso = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`;
    const to = split(from);
    setBusy(true);
    try {
      await mutate("/api/recurring-obligations", "POST", { name: name.trim(), kind: "subscription", amount: Number(amount), frequency: "monthly", next_due_date: iso, autopay: true, pay_card_id: to.card_id, pay_account_id: to.account_id });
      toast(`${name.trim()} added. First autopay on ${fmtDate(iso, true)}`);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title="Add a subscription" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={submit}>{busy ? "Saving…" : "Add"}</button></>}>
      <div className="form-grid">
        <div className="field"><label htmlFor="as-name">Name</label><input id="as-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Netflix" /></div>
        <div className="field"><label htmlFor="as-amt">Amount each month (₹)</label><input id="as-amt" className="input" type="number" inputMode="decimal" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="199" /></div>
        <div className="field"><label htmlFor="as-day">Day of the month</label><input id="as-day" className="input" type="number" inputMode="numeric" min={1} max={31} value={day} onChange={(e) => setDay(e.target.value)} placeholder="15" /></div>
        <div className="field"><label>Paid from</label><PaidFrom data={data} cards value={from} onChange={setFrom} label="Paid from" /></div>
      </div>
      {err && <div className="field-error mt-1">{err}</div>}
    </Modal>
  );
}
