"use client";
import Link from "next/link";
import { CalendarClock, Check, Receipt, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";
import { CardBillDialog, PAYABLE_SOURCES } from "./CardBillDialog";
import { mutate, useApi } from "@/lib/api";
import { fmtDate, inr, pct, sentence, todayISO } from "@/lib/format";
import type { LoanRow, Obligation, Row } from "@/lib/types";
import { DataTable, type Column } from "./DataTable";
import { toast } from "./Toast";
import { EmptyState, LoadingState, ProgressIndicator, StatusBadge } from "./ui";

/* ----------------------------------------------------------- lookups map */
export function useNameMap(path: string, field = "name") {
  const { data } = useApi<Row[]>(path);
  return useMemo(() => {
    const m = new Map<number, string>();
    (data ?? []).forEach((r) => m.set(r.id, String(r[field] ?? "")));
    return m;
  }, [data, field]);
}

/* ------------------------------------------------------- ObligationList */
export function daysLabel(o: Obligation) {
  if (o.status === "paid") return "Paid";
  if (o.days_remaining < 0) return `${Math.abs(o.days_remaining)}d overdue`;
  if (o.days_remaining === 0) return "Today";
  if (o.days_remaining === 1) return "Tomorrow";
  return `${o.days_remaining} days`;
}

export async function toggleObligationPaid(o: Obligation) {
  // v29.16: a payment matched to a recorded row is undone with "not this payment".
  const status = o.matched ? "not_matched" : o.status === "paid" ? "unpaid" : "paid";
  await mutate("/api/obligations/mark", "POST", {
    source: o.source,
    source_id: o.source_id,
    due_date: o.due_date,
    status,
  });
  toast(o.matched ? "Not matched: this payment is still due" : o.status === "paid" ? "Marked as unpaid" : "Marked as paid");
}

const undoLabel = (o: Obligation) => (o.matched ? "Not this payment" : o.auto_paid ? "Not paid" : "Undo");

/** v29.29: the paying bank or card is known, so one tap is enough. */
const oneTap = (o: Obligation) => o.status !== "paid" && !o.estimated && !!o.pay_from && ["sip", "recurring", "insurance"].includes(o.source);

async function payFromUsual(o: Obligation) {
  const late = o.days_remaining < 0;
  await mutate("/api/obligations/mark", "POST", {
    source: o.source, source_id: o.source_id, due_date: o.due_date, status: "paid", paid_on: late ? o.due_date : todayISO(), amount: o.amount,
    ...(o.pay_card_id ? { card_id: o.pay_card_id } : { account_id: o.pay_account_id }),
  });
  toast(`Marked paid from ${o.pay_from}`);
}

/** Who pays it, in a few words. */
const howPaid = (o: Obligation) => (o.auto_paid ? `Auto paid${o.pay_from ? ` from ${o.pay_from}` : ""}` : o.failed ? "Autopay did not go through" : o.autopay && o.status !== "paid" ? `Autopay${o.pay_from ? ` from ${o.pay_from}` : ""}` : o.pay_from ? `From ${o.pay_from}` : null);

/** Skip one SIP instalment: it is then neither invested nor still due this month. */
export async function skipSipInstalment(o: Obligation) {
  await mutate(`/api/sips/${o.source_id}/skip`, "POST", { due_date: o.due_date });
  toast("Instalment skipped: not counted as invested or as still due");
}

export function ObligationList({ items, loading, limit = 7, compact }: { items?: Obligation[]; loading?: boolean; limit?: number; compact?: boolean }) {
  if (loading && !items) return <LoadingState rows={6} />;
  const list = (items ?? []).slice(0, limit);
  if (!list.length)
    return (
      <EmptyState
        icon={CalendarClock}
        title="No upcoming obligations"
        description="SIPs, EMIs, insurance premiums, card payments and recurring bills appear here once their schedules are recorded."
        compact={compact}
      />
    );
  return (
    <div className="stat-list">
      {list.map((o) => (
        <div key={`${o.source}-${o.source_id}-${o.due_date}`} className="stat-line" style={{ alignItems: "center", borderBottomStyle: "solid" }}>
          <div style={{ display: "flex", gap: 12, alignItems: "center", minWidth: 0 }}>
            <div style={{ width: 42, textAlign: "center", flexShrink: 0 }}>
              <div className="eyebrow" style={{ fontSize: 10 }}>{fmtDate(o.due_date, true).split(" ")[1]}</div>
              <div className="serif" style={{ fontSize: 18, fontWeight: 600, color: "var(--navy)", lineHeight: 1 }}>{fmtDate(o.due_date, true).split(" ")[0]}</div>
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="cell-main" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{o.description}</div>
              <div className="cell-sub">
                {o.kind}
                {o.estimated && <> · <span style={{ color: "var(--warning)" }}>estimated</span></>}
                {!o.confirmed && <> · unconfirmed</>}
              </div>
            </div>
          </div>
          <div style={{ textAlign: "right", flexShrink: 0 }}>
            <div className="num" style={{ fontWeight: 600 }}>{inr(o.amount)}</div>
            <div className="small" style={{ color: o.status === "overdue" ? "var(--negative)" : o.status === "paid" ? "var(--positive)" : "var(--text-muted)" }}>
              {daysLabel(o)}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function ObligationTable({ items, loading }: { items?: Obligation[]; loading?: boolean }) {
  const [bill, setBill] = useState<Obligation | null>(null);
  const markPaid = (o: Obligation) => {
    // Payments that move money open a dialog for the amount and the paying account.
    if (o.status !== "paid" && PAYABLE_SOURCES.includes(o.source)) return setBill(o);
    toggleObligationPaid(o).catch((e) => toast(e.message, "error"));
  };
  const cols: Column<Obligation & { id?: number }>[] = [
    { key: "due_date", header: "Due date", render: (o) => <span className="nowrap">{fmtDate(o.due_date)}</span> },
    {
      key: "description",
      header: "Description",
      render: (o) => (
        <div>
          <div className="cell-main">{o.description}</div>
          {(howPaid(o) || o.note) && <div className="cell-sub">{[howPaid(o), o.note].filter(Boolean).join(". ")}</div>}
        </div>
      ),
    },
    { key: "kind", header: "Type" },
    { key: "amount", header: "Amount", align: "right", render: (o) => inr(o.amount) },
    { key: "days_remaining", header: "Days", align: "right", render: (o) => daysLabel(o) },
    {
      key: "status",
      header: "Status",
      render: (o) => (
        <div className="flex wrap" style={{ gap: 4 }}>
          {o.auto_paid ? <StatusBadge label="Auto paid" tone="positive" /> : o.autopay && o.status !== "paid" && !o.failed ? <StatusBadge label="Autopay" tone="info" /> : <StatusBadge status={o.status} />}
          {o.matched && <StatusBadge label="Matched" tone="positive" />}
          {o.estimated && <StatusBadge label="Estimated" tone="warning" />}
          {!o.confirmed && <StatusBadge label="Unconfirmed" tone="" />}
        </div>
      ),
    },
    {
      key: "actions",
      header: "",
      align: "right",
      render: (o) => (
        <div className="flex" style={{ gap: 6, justifyContent: "flex-end" }}>
          {o.source === "sip" && o.status !== "paid" && (
            <button className="btn sm tone-skip" title="I didn't invest this month" onClick={() => skipSipInstalment(o).catch((e) => toast(e.message, "error"))}>Skip</button>
          )}
          {oneTap(o) && !(o.autopay && !o.failed) && <button className="btn sm teal" onClick={() => payFromUsual(o).catch((e) => toast(e.message, "error"))}><Check size={13} /> Paid from {o.pay_from}</button>}
          <button className="btn sm" onClick={() => markPaid(o)}>
            {oneTap(o) && !(o.autopay && !o.failed) ? "Other" : o.status === "paid" ? <><Undo2 size={13} /> {undoLabel(o)}</> : <><Check size={13} /> Mark paid</>}
          </button>
        </div>
      ),
    },
  ];
  return (
    <>
    {bill && <CardBillDialog ob={bill} onClose={() => setBill(null)} />}
    <DataTable
      columns={cols}
      rows={items}
      loading={loading}
      rowKey={(o) => `${o.source}-${o.source_id}-${o.due_date}`}
      card={(o) => (
        <div className="txn-card">
          <div className="ob-date">
            <span>{fmtDate(o.due_date, true).split(" ")[1]}</span>
            <strong>{fmtDate(o.due_date, true).split(" ")[0]}</strong>
          </div>
          <div className="txn-main">
            <div className="cell-main txn-title">{o.description}</div>
            <div className="cell-sub">
              {howPaid(o) ?? o.kind} · <span className={o.status === "overdue" ? "neg" : ""}>{daysLabel(o)}</span>
              {o.estimated ? " · estimated" : ""}
            </div>
          </div>
          <div className="txn-amt" style={{ textAlign: "right" }}>
            <div className="num" style={{ fontWeight: 600 }}>{inr(o.amount)}</div>
            <button className="link-btn small" onClick={() => (oneTap(o) ? payFromUsual(o).catch((e) => toast(e.message, "error")) : markPaid(o))}>
              {o.status === "paid" ? undoLabel(o) : "Mark paid"}
            </button>
            {o.source === "sip" && o.status !== "paid" && (
              <button className="link-btn small skip-pill" style={{ marginLeft: 8 }} onClick={() => skipSipInstalment(o).catch((e) => toast(e.message, "error"))}>Skip</button>
            )}
          </div>
        </div>
      )}
      empty={<EmptyState icon={CalendarClock} title="Nothing scheduled in this window" description="Only confirmed schedules from SIPs, loans, insurance, cards and recurring obligations are shown." />}
    />
    </>
  );
}

/* ---------------------------------------------------- TransactionsTable */
export const TYPE_LABEL: Record<string, string> = {
  income: "Income",
  expense: "Expense",
  investment: "Investment",
  loan_payment: "Loan payment",
  transfer: "Transfer",
};

export function signedAmount(t: Row) {
  const a = Number(t.amount);
  const type = String(t.txn_type);
  if (type === "income") return <span className="num pos">+{inr(a, { decimals: true })}</span>;
  if (type === "transfer") return <span className="num soft">{inr(a, { decimals: true })}</span>;
  return <span className="num">−{inr(a, { decimals: true })}</span>;
}

const TYPE_TONE: Record<string, string> = { income: "in", expense: "out", investment: "inv", loan_payment: "loan", transfer: "xfer" };

/** Phone card for a transaction row. */
export function TxnCard({ t, account, actions }: { t: Row; account?: string; actions?: React.ReactNode }) {
  const type = String(t.txn_type);
  return (
    <div className="txn-card">
      <span className={`txn-dot ${TYPE_TONE[type] ?? ""}`} aria-hidden>
        {String(t.category ?? TYPE_LABEL[type] ?? "?").charAt(0)}
      </span>
      <div className="txn-main">
        <div className="cell-main txn-title">{String(t.description)}</div>
        <div className="cell-sub">
          {fmtDate(String(t.txn_date), true)} · {t.category ? String(t.category) : TYPE_LABEL[type]}
          {account ? ` · ${account}` : ""}
          {t.status !== "cleared" ? ` · ${String(t.status)}` : ""}
        </div>
      </div>
      <div className="txn-amt">{signedAmount(t)}</div>
      {actions}
    </div>
  );
}

export function RecentTransactions({ rows, loading }: { rows?: Row[]; loading?: boolean }) {
  const accounts = useNameMap("/api/accounts");
  const cols: Column<Row>[] = [
    { key: "txn_date", header: "Date", render: (t) => <span className="nowrap">{fmtDate(String(t.txn_date))}</span> },
    { key: "description", header: "Description", render: (t) => <span className="cell-main">{String(t.description)}</span> },
    { key: "category", header: "Category", render: (t) => (t.category ? String(t.category) : <span className="muted">Uncategorised</span>) },
    { key: "account_id", header: "Account", render: (t) => (t.account_id ? accounts.get(Number(t.account_id)) ?? "—" : "—") },
    { key: "txn_type", header: "Type", render: (t) => TYPE_LABEL[String(t.txn_type)] ?? String(t.txn_type) },
    { key: "amount", header: "Amount", align: "right", render: signedAmount, sortValue: (t) => Number(t.amount) },
    { key: "status", header: "Status", render: (t) => <StatusBadge status={String(t.status)} /> },
  ];
  return (
    <DataTable
      columns={cols}
      rows={rows}
      loading={loading}
      pageSize={8}
      card={(t) => <TxnCard t={t} account={t.account_id ? accounts.get(Number(t.account_id)) : undefined} />}
      empty={<EmptyState icon={Receipt} title="No transactions yet" description="Record income, expenses, investments and transfers on the Transactions page." action={<Link className="btn sm" href="/transactions">Add a transaction</Link>} />}
    />
  );
}

/* --------------------------------------------------------- LoanProgress */
export function LoanProgressList({ loans, loading }: { loans?: LoanRow[]; loading?: boolean }) {
  if (loading && !loans) return <LoadingState rows={4} />;
  const active = (loans ?? []).filter((l) => l.status === "active");
  if (!active.length) return <EmptyState title="No active loans" description="Loans you add appear here with repayment progress." compact />;
  return (
    <div>
      {active.map((l) => (
        <div className="progress-row" key={l.id}>
          <div className="top">
            <span className="cell-main">{l.name}</span>
            <span className="num soft">{pct(l.progress_pct, 0)} repaid</span>
          </div>
          <ProgressIndicator value={l.progress_pct} tone="navy" label={`${l.name} repayment progress`} />
          <div className="flex between small muted">
            <span>Outstanding {inr(l.outstanding_principal)}</span>
            <span>of {inr(l.principal)}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

export function kindLabel(k: string) {
  return sentence(k);
}
