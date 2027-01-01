"use client";
/**
 * v29.19 Email inbox: what Kosh read from your bank, card and SIP alert emails
 * (fetched at 8 AM, 1 PM and 8 PM India time while Kosh runs on the laptop),
 * what it booked or marked paid, and the few it needs you to decide.
 */
import { useMemo, useState } from "react";
import { CheckCircle2, Clock, MailCheck, MailQuestion, RefreshCw, Undo2, X } from "lucide-react";
import { Insight, plural } from "@/components/Insight";
import { Modal } from "@/components/forms";
import { toast } from "@/components/Toast";
import { Alert, EmptyState, LoadingState, PageHeader, Segmented, StatusBadge, Tabs } from "@/components/ui";
import { mutate, useApi } from "@/lib/api";
import { fmtDate, inr } from "@/lib/format";
import type { Row } from "@/lib/types";

type Suggestion = {
  mode?: Mode;
  category?: string;
  account_id?: number | null;
  card_id?: number | null;
  to_account_id?: number | null;
  person_kind?: string;
  person_id?: number;
  options?: { source: string; source_id: number; due_date: string; description: string; amount: number }[];
};
type Item = {
  id: number;
  status: "pending" | "review" | "booked" | "duplicate" | "merged" | "ignored";
  kind: string;
  amount: number;
  date: string | null;
  sender: string | null;
  subject: string | null;
  counterparty: string | null;
  info: string | null;
  account_last4: string | null;
  card_last4: string | null;
  account: { id: number; name: string } | null;
  card: { id: number; name: string } | null;
  reason: string | null;
  suggestion: Suggestion;
  transaction_id: number | null;
  can_undo: boolean;
  direction: "in" | "out" | "move";
};
type Status = {
  configured: boolean;
  disabled: boolean;
  address: string | null;
  times: string[];
  next_run: string | null;
  last_attempt: string | null;
  last_success: string | null;
  last_error: string | null;
  last_result: { emails: number; new: number; booked?: number; duplicate?: number; merged?: number } | null;
  waiting_for_you: number;
  waiting_for_pair: number;
};
type Mode = "spend" | "income" | "investment" | "transfer" | "card_payment" | "person" | "obligation";
type View = "review" | "pending" | "booked" | "known" | "ignored";
/** v29.22: the "done" list split into Booked / Already in Kosh / Ignored (same API view, filtered by status). */
const DONE_STATUSES: Record<string, string[]> = { booked: ["booked"], known: ["duplicate", "merged"], ignored: ["ignored"] };

const KIND_LABEL: Record<string, string> = {
  account_debit: "Bank debit",
  account_credit: "Money in",
  card_spend: "Card spend",
  card_payment: "Card bill paid",
  sip_allotment: "SIP",
  atm_withdrawal: "ATM cash",
  unparsed: "Unread email",
};
const STATUS_TONE: Record<string, string> = { booked: "positive", duplicate: "navy", merged: "navy", ignored: "", review: "warning", pending: "info" };
const STATUS_LABEL: Record<string, string> = { booked: "Booked", duplicate: "Already in Kosh", merged: "Paired", ignored: "Ignored", review: "Needs you", pending: "Waiting" };

function when(iso: string | null) {
  if (!iso) return "never";
  const d = new Date(iso);
  return d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export default function InboxPage() {
  const [view, setView] = useState<View>("review");
  const st = useApi<Status>("/api/inbox/status");
  const apiView = view === "review" || view === "pending" ? view : "done";
  const raw = useApi<Item[]>(`/api/inbox?view=${apiView}`);
  const list = { ...raw, data: raw.data && DONE_STATUSES[view] ? raw.data.filter((it) => DONE_STATUSES[view].includes(it.status)) : raw.data };
  const [busy, setBusy] = useState(false);
  const [booking, setBooking] = useState<Item | null>(null);
  const s = st.data;

  async function fetchNow() {
    setBusy(true);
    try {
      const r = await mutate<{ ok: boolean; error?: string; new?: number; emails?: number }>("/api/inbox/fetch", "POST");
      if (r.ok) toast(`Checked ${r.emails ?? 0} emails · ${r.new ?? 0} new`);
      else toast(r.error ?? "Could not fetch", "error");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }
  async function act(it: Item, what: "ignore" | "undo") {
    try {
      await mutate(`/api/inbox/${it.id}/${what}`, "POST", {});
      toast(what === "ignore" ? "Ignored" : "Undone: it's waiting for you again");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  const last = s?.last_result;
  return (
    <>
      <PageHeader
        title="Email Inbox"
        description="Transactions read from your bank, card and SIP alert emails. Kosh checks Gmail at 8 AM, 1 PM and 8 PM, books what is certain, matches EMIs, SIPs and card bills, and asks you about the rest."
        actions={
          <button className="btn primary" onClick={fetchNow} disabled={busy || !s?.configured}>
            <RefreshCw size={15} className={busy ? "spin" : ""} /> {busy ? "Checking…" : "Check email now"}
          </button>
        }
      />
      {st.error && <Alert tone="error">{st.error}</Alert>}
      {!s ? (
        <LoadingState height={90} />
      ) : !s.configured ? (
        <SetupCard />
      ) : (
        <Insight
          icon={s.waiting_for_you ? MailQuestion : MailCheck}
          eyebrow={`Runs at ${s.times.join(", ")} · ${s.address ?? ""}`}
          tone={s.last_error ? "neg" : s.waiting_for_you ? "warn" : "teal"}
          headline={
            s.last_error ? (
              <>The last check didn&apos;t work: {s.last_error}</>
            ) : s.waiting_for_you ? (
              <>{plural(s.waiting_for_you, "email")} need{s.waiting_for_you === 1 ? "s" : ""} you: Kosh wasn&apos;t sure what {s.waiting_for_you === 1 ? "it is" : "they are"}. Everything else is booked.</>
            ) : (
              <>All caught up. Every alert email so far is booked, matched or already in Kosh.</>
            )
          }
          facts={[
            { label: "Last checked", value: when(s.last_success) },
            s.next_run ? { label: "Next check", value: when(s.next_run) } : null,
            last ? { label: "New last time", value: String(last.new ?? 0) } : null,
            s.waiting_for_pair ? { label: "Waiting for its other email", value: String(s.waiting_for_pair) } : null,
          ]}
        />
      )}

      <div className="section">
        <Tabs<View>
          tabs={[
            { value: "review", label: `Needs you${s?.waiting_for_you ? ` (${s.waiting_for_you})` : ""}` },
            { value: "pending", label: `Waiting${s?.waiting_for_pair ? ` (${s.waiting_for_pair})` : ""}` },
            { value: "booked", label: "Booked" },
            { value: "known", label: "Already in Kosh" },
            { value: "ignored", label: "Ignored" },
          ]}
          value={view}
          onChange={setView}
        />
        <div className="card" style={{ marginTop: 12 }}>
          {list.error && <Alert tone="error">{list.error}</Alert>}
          {list.loading ? (
            <LoadingState rows={5} />
          ) : !list.data?.length ? (
            <EmptyState
              icon={view === "review" ? CheckCircle2 : Clock}
              title={view === "review" ? "Nothing needs you" : view === "pending" ? "Nothing waiting" : view === "booked" ? "Nothing booked yet" : view === "known" ? "No duplicates found" : "Nothing ignored"}
              description={
                view === "pending"
                  ? "A bank debit to CRED waits up to 3 days for the card's own email, so Kosh knows which card was paid."
                  : view === "booked"
                    ? "Emails Kosh turned into transactions show here, with Undo."
                    : view === "known"
                      ? "Emails for transactions already in Kosh (or paired with another email) show here."
                      : view === "ignored"
                        ? "Emails you chose to ignore show here, with Undo."
                        : undefined
              }
            />
          ) : (
            <div className="dt-cards">
              {list.data.map((it) => (
                <InboxRow key={it.id} it={it} onBook={() => setBooking(it)} onAct={(w) => act(it, w)} />
              ))}
            </div>
          )}
        </div>
      </div>
      {booking && <BookDialog it={booking} onClose={() => setBooking(null)} />}
    </>
  );
}

function InboxRow({ it, onBook, onAct }: { it: Item; onBook: () => void; onAct: (w: "ignore" | "undo") => void }) {
  const where = it.card?.name ?? it.account?.name ?? (it.card_last4 ? `card ••${it.card_last4}` : it.account_last4 ? `a/c ••${it.account_last4}` : null);
  const sign = it.direction === "in" ? "+" : it.direction === "out" ? "−" : "";
  return (
    <div className="dt-card">
      <div className="txn-card">
        <span className={`txn-dot ${it.direction === "in" ? "in" : it.direction === "move" ? "xfer" : it.kind === "sip_allotment" ? "inv" : "out"}`} aria-hidden>
          {(it.counterparty ?? KIND_LABEL[it.kind] ?? "?").trim().charAt(0).toUpperCase()}
        </span>
        <div className="txn-main">
          <div className="txn-title cell-main">{it.counterparty || KIND_LABEL[it.kind] || "Email"}</div>
          <div className="small muted">
            {KIND_LABEL[it.kind] ?? it.kind}
            {where ? ` · ${where}` : ""}
            {it.date ? ` · ${fmtDate(it.date, true)}` : ""}
          </div>
          {it.reason && <div className="small" style={{ marginTop: 3 }}>{it.reason}</div>}
        </div>
        <b className={`txn-amt num ${it.direction === "in" ? "pos" : ""}`}>{sign}{inr(it.amount, { decimals: true })}</b>
      </div>
      <div className="row-actions" style={{ justifyContent: "flex-end", marginTop: 8, gap: 6 }}>
        <StatusBadge label={STATUS_LABEL[it.status]} tone={STATUS_TONE[it.status]} />
        {(it.status === "review" || it.status === "pending") && (
          <>
            <button className="btn sm primary" onClick={onBook}>Book it</button>
            <button className="btn sm ghost" onClick={() => onAct("ignore")}><X size={13} /> Ignore</button>
          </>
        )}
        {it.can_undo && (
          <button className="btn sm ghost" onClick={() => onAct("undo")}><Undo2 size={13} /> Undo</button>
        )}
      </div>
    </div>
  );
}

const MODES: { value: Mode; label: string }[] = [
  { value: "spend", label: "Spend" },
  { value: "income", label: "Money in" },
  { value: "person", label: "Person" },
  { value: "transfer", label: "Transfer" },
  { value: "card_payment", label: "Card bill" },
  { value: "investment", label: "Investment" },
];
const PERSON_KINDS = [
  { value: "lent", label: "I lent them money" },
  { value: "settlement_paid", label: "I paid back what I owed" },
  { value: "settlement_received", label: "They paid me back" },
  { value: "borrowed", label: "I borrowed from them" },
];

function BookDialog({ it, onClose }: { it: Item; onClose: () => void }) {
  const sg = it.suggestion ?? {};
  const accounts = useApi<Row[]>("/api/accounts").data ?? [];
  const cards = useApi<Row[]>("/api/credit-cards").data ?? [];
  const people = useApi<Row[]>("/api/people").data ?? [];
  const cats = useApi<Row[]>("/api/categories").data ?? [];
  const [mode, setMode] = useState<Mode>(sg.mode === "obligation" ? "obligation" : (sg.mode ?? (it.direction === "in" ? "income" : "spend")));
  const [accountId, setAccountId] = useState<string>(String(sg.account_id ?? it.account?.id ?? ""));
  const [cardId, setCardId] = useState<string>(String(sg.card_id ?? it.card?.id ?? ""));
  const [toAccountId, setToAccountId] = useState<string>(String(sg.to_account_id ?? ""));
  const [category, setCategory] = useState<string>(sg.category ?? "");
  const [remember, setRemember] = useState(true);
  const [personId, setPersonId] = useState<string>(sg.person_id ? String(sg.person_id) : "");
  const [newPerson, setNewPerson] = useState<string>(it.counterparty ?? "");
  const [personKind, setPersonKind] = useState<string>(sg.person_kind ?? (it.direction === "in" ? "settlement_received" : "lent"));
  const [option, setOption] = useState<number>(0);
  const [busy, setBusy] = useState(false);

  const kindFor = mode === "spend" ? "expense" : mode;
  const catOptions = useMemo(
    () => cats.filter((c) => c.kind === kindFor && !c.archived).map((c) => String(c.name)),
    [cats, kindFor],
  );
  const openAccounts = accounts.filter((a) => !a.archived);
  const openCards = cards.filter((c) => !c.archived);

  async function save() {
    const body: Record<string, unknown> = { mode };
    const num = (v: string) => (v ? Number(v) : null);
    if (mode === "spend" || mode === "investment") {
      if (cardId) body.card_id = num(cardId);
      else body.account_id = num(accountId);
      body.category = category || null;
      body.remember = remember;
    } else if (mode === "income") {
      body.account_id = num(accountId);
      body.category = category || null;
      body.remember = remember;
    } else if (mode === "transfer") {
      body.account_id = num(accountId);
      body.to_account_id = num(toAccountId);
    } else if (mode === "card_payment") {
      body.card_id = num(cardId);
      body.account_id = num(accountId);
    } else if (mode === "person") {
      body.account_id = num(accountId);
      body.person_kind = personKind;
      if (personId && personId !== "new") body.person_id = Number(personId);
      else body.new_person = newPerson;
    } else if (mode === "obligation" && sg.options?.[option]) {
      const o = sg.options[option];
      Object.assign(body, { source: o.source, source_id: o.source_id, due_date: o.due_date, label: o.description, account_id: num(accountId) });
    }
    setBusy(true);
    try {
      await mutate(`/api/inbox/${it.id}/accept`, "POST", body);
      toast("Booked");
      onClose();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  const acctSelect = (label: string, value: string, set: (v: string) => void, hint?: string) => (
    <div className="field">
      <label>{label}</label>
      <select className="select" value={value} onChange={(e) => set(e.target.value)}>
        <option value="">Pick…</option>
        {openAccounts.map((a) => <option key={String(a.id)} value={String(a.id)}>{String(a.name)}</option>)}
      </select>
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
  const cardSelect = (
    <div className="field">
      <label>Card</label>
      <select className="select" value={cardId} onChange={(e) => setCardId(e.target.value)}>
        <option value="">{mode === "spend" ? "Not a card spend" : "Pick…"}</option>
        {openCards.map((c) => <option key={String(c.id)} value={String(c.id)}>{String(c.name)}{c.last4 ? ` ••${c.last4}` : ""}</option>)}
      </select>
    </div>
  );

  return (
    <Modal
      title={`${inr(it.amount, { decimals: true })} · ${it.counterparty || KIND_LABEL[it.kind] || "Email"}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Book it"}</button>
        </>
      }
    >
      <p className="small muted" style={{ marginTop: 0 }}>
        {it.date ? fmtDate(it.date) : ""} · {it.subject}
        {it.info ? <><br />{it.info}</> : null}
      </p>
      {mode !== "obligation" || !sg.options?.length ? (
        <Segmented<Mode> options={MODES} value={mode} onChange={setMode} />
      ) : (
        <Segmented<Mode> options={[{ value: "obligation", label: "Scheduled payment" }, ...MODES]} value={mode} onChange={setMode} />
      )}
      <div className="form-grid" style={{ marginTop: 14 }}>
        {mode === "obligation" && sg.options?.length ? (
          <div className="field wide">
            <label>Which one?</label>
            <select className="select" value={option} onChange={(e) => setOption(Number(e.target.value))}>
              {sg.options.map((o, i) => <option key={i} value={i}>{o.description} · {inr(o.amount)} · due {fmtDate(o.due_date, true)}</option>)}
            </select>
          </div>
        ) : null}
        {(mode === "spend" || mode === "investment") && (
          <>
            {cardSelect}
            {!cardId && acctSelect("Paid from", accountId, setAccountId)}
          </>
        )}
        {mode === "income" && acctSelect("Into", accountId, setAccountId)}
        {(mode === "spend" || mode === "income" || mode === "investment") && (
          <div className="field">
            <label>Category</label>
            <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">Pick…</option>
              {catOptions.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        )}
        {(mode === "spend" || mode === "income") && it.counterparty && (
          <label className="check field wide">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            Next time, book {it.counterparty} as this category without asking
          </label>
        )}
        {mode === "transfer" && (
          <>
            {acctSelect("From", accountId, setAccountId)}
            {acctSelect("To", toAccountId, setToAccountId, "A transfer is never counted as income or spending.")}
          </>
        )}
        {mode === "card_payment" && (
          <>
            {cardSelect}
            {acctSelect("Paid from", accountId, setAccountId)}
          </>
        )}
        {mode === "person" && (
          <>
            <div className="field">
              <label>Person</label>
              <select className="select" value={personId} onChange={(e) => setPersonId(e.target.value)}>
                <option value="">New person…</option>
                {people.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.name)}</option>)}
              </select>
            </div>
            {!personId && (
              <div className="field">
                <label>Name</label>
                <input className="input" value={newPerson} onChange={(e) => setNewPerson(e.target.value)} />
              </div>
            )}
            <div className="field wide">
              <label>What was it?</label>
              <select className="select" value={personKind} onChange={(e) => setPersonKind(e.target.value)}>
                {PERSON_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
              </select>
              <span className="hint">Goes to People &amp; Settlements and moves the bank balance; not counted as income or spending.</span>
            </div>
            {acctSelect(it.direction === "in" ? "Into" : "From", accountId, setAccountId)}
          </>
        )}
        {mode === "obligation" && acctSelect("Paid from", accountId, setAccountId)}
      </div>
    </Modal>
  );
}

function SetupCard() {
  return (
    <section className="card section" style={{ padding: "18px 20px" }}>
      <h3 style={{ marginTop: 0 }}>Connect Gmail (one time, about 5 minutes)</h3>
      <ol className="small" style={{ lineHeight: 1.7, paddingLeft: 18 }}>
        <li>Turn on 2-Step Verification for your Google account, if it isn&apos;t on: myaccount.google.com → Security.</li>
        <li>Open <b>myaccount.google.com/apppasswords</b>, type the name <b>Kosh</b>, press Create and copy the 16-letter password.</li>
        <li>On the laptop, double-click <b>scripts\windows\setup_gmail.bat</b>, enter your Gmail address and paste that password.</li>
        <li>Kosh restarts and checks your email straight away, then at 8 AM, 1 PM and 8 PM.</li>
      </ol>
      <p className="small muted" style={{ marginBottom: 0 }}>
        Kosh only reads alert emails from your banks, cards, CRED and Groww. It opens Gmail read-only: nothing is marked read, moved or sent. The password stays in kosh.env on the laptop, never in backups.
      </p>
    </section>
  );
}
