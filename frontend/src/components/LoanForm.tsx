"use client";
import { useMemo, useState, type ReactNode } from "react";
import { FormSection, Modal } from "@/components/forms";
import { toast } from "@/components/Toast";
import { api, mutate, useApi } from "@/lib/api";
import { fmtDate, inr, isoOf, monthDay, nextDue, parseISO, startFromRemaining } from "@/lib/format";
import type { LoanRow, Row } from "@/lib/types";

export const REPAYMENT_MODES = [
  { value: "auto_debit", label: "Auto-debit from bank account" },
  { value: "card_emi", label: "Credit card EMI" },
  { value: "manual", label: "Paid manually (UPI / cash / cheque)" },
  { value: "other", label: "Other" },
];
export const MODE_LABEL: Record<string, string> = {
  auto_debit: "Bank auto-debit",
  card_emi: "Credit card EMI",
  manual: "Paid manually",
  other: "Other",
};
const LOAN_TYPES = [
  ["home", "Home"],
  ["car", "Car / vehicle"],
  ["personal", "Personal"],
  ["education", "Education"],
  ["gold", "Gold"],
  ["consumer", "Product / gadget EMI"],
  ["other", "Other"],
];
const NEW_PERSON = "__new__";

type V = Record<string, string>;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

/** Add / edit a loan or EMI. Dates come from tenure + months left. */
export function LoanForm({ row, summary, onClose }: { row: Row | null; summary?: LoanRow; onClose: () => void }) {
  const cards = useApi<Row[]>("/api/credit-cards");
  const accounts = useApi<Row[]>("/api/accounts");
  const people = useApi<Row[]>("/api/people");
  const editing = !!row;

  const [v, setV] = useState<V>(() => ({
    name: str(row?.name),
    lender: str(row?.lender),
    loan_type: str(row?.loan_type ?? "personal"),
    status: str(row?.status ?? "active"),
    repayment_mode: str(row?.repayment_mode ?? (row ? "" : "auto_debit")),
    account_id: str(row?.account_id),
    card_id: str(row?.card_id),
    principal: str(row?.principal),
    outstanding_principal: str(row?.outstanding_principal),
    interest_rate: str(row?.interest_rate),
    emi_amount: str(row?.emi_amount),
    emi_day: str(row?.emi_day ?? 5),
    tenure_months: str(row?.tenure_months),
    remaining: str(summary?.remaining_months ?? ""),
    start_date: str(row?.start_date),
    for_person_id: str(row?.for_person_id),
    new_person: "",
    friend_share: str(row?.friend_share),
    notes: str(row?.notes),
    renewal_date: str(row?.renewal_date),
  }));
  // v29.25: gold-loan style: interest paid yearly at renewal, no EMI
  const [interestOnly, setInterestOnly] = useState(!!row?.interest_only);
  const [dateMode, setDateMode] = useState<"remaining" | "start">(row?.start_date && summary?.remaining_months == null ? "start" : "remaining");
  const [forFriend, setForFriend] = useState(!!row?.for_person_id);
  const [shareMode, setShareMode] = useState<"full" | "fixed">(row?.friend_share != null ? "fixed" : "full");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string, val: string) => setV((s) => ({ ...s, [k]: val }));

  const card = (cards.data ?? []).find((c) => String(c.id) === v.card_id);
  const isCard = v.repayment_mode === "card_emi";
  const cardDay = isCard && card?.due_day ? Number(card.due_day) : null;
  const day = cardDay ?? Number(v.emi_day || 0);
  const tenure = Number(v.tenure_months || 0);
  const remaining = Number(v.remaining || 0);

  // Work out start / end dates live.
  const sched = useMemo(() => {
    if (!(day >= 1 && day <= 31) || !(tenure > 0)) return null;
    let start: Date | null = null;
    if (dateMode === "remaining") {
      if (v.remaining === "" || remaining < 0 || remaining > tenure) return null;
      start = startFromRemaining(tenure, remaining, day);
    } else if (v.start_date) {
      start = monthDay(parseISO(v.start_date), 0, day);
    }
    if (!start) return null;
    const end = monthDay(start, tenure - 1, day);
    const nd = nextDue(day);
    const left = dateMode === "remaining" ? remaining : Math.max(0, Math.min(tenure, (end.getFullYear() - nd.getFullYear()) * 12 + end.getMonth() - nd.getMonth() + 1));
    return { start, end, left, next: left > 0 ? nd : null };
  }, [day, tenure, remaining, dateMode, v.remaining, v.start_date]);

  const emi = Number(v.emi_amount || 0);
  const share = shareMode === "full" ? emi : Number(v.friend_share || 0);
  const friendName =
    v.for_person_id === NEW_PERSON ? v.new_person.trim() : str((people.data ?? []).find((p) => String(p.id) === v.for_person_id)?.name);
  const friendFrom = row?.friend_from_date ? String(row.friend_from_date) : sched?.next ? isoOf(sched.next) : null;
  const friendCount = sched && friendFrom ? countFrom(sched.start, tenure, day, friendFrom) : 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!v.name.trim()) return setError("Loan name is required");
    if (v.principal === "" || v.outstanding_principal === "") return setError("Original and outstanding principal are required");
    if (isCard && !v.card_id) return setError("Pick the credit card this EMI is on");
    if (v.tenure_months && !(tenure > 0)) return setError("Tenure must be at least 1 month");
    if (dateMode === "remaining" && v.remaining !== "" && (remaining < 0 || remaining > tenure))
      return setError("Months left must be between 0 and the tenure");
    if (forFriend) {
      if (!v.for_person_id || (v.for_person_id === NEW_PERSON && !v.new_person.trim())) return setError("Choose who repays you");
      if (!sched) return setError("Enter the tenure and months left so their EMIs can be scheduled");
      if (shareMode === "fixed" && !(share > 0)) return setError("Enter how much they pay each month");
    }
    setBusy(true);
    try {
      let personId: number | null = forFriend && v.for_person_id !== NEW_PERSON ? Number(v.for_person_id) : null;
      if (forFriend && v.for_person_id === NEW_PERSON) {
        const p = await api<Row>("/api/people", { method: "POST", json: { name: v.new_person.trim() } });
        personId = p.id;
      }
      const num = (s: string) => (s === "" ? null : Number(s));
      const payload: Record<string, unknown> = {
        name: v.name.trim(),
        lender: v.lender.trim() || null,
        loan_type: v.loan_type || "personal",
        status: v.status || "active",
        repayment_mode: v.repayment_mode || null,
        account_id: !isCard && v.account_id ? Number(v.account_id) : null,
        card_id: isCard && v.card_id ? Number(v.card_id) : null,
        principal: Number(v.principal),
        outstanding_principal: Number(v.outstanding_principal),
        interest_rate: num(v.interest_rate),
        emi_amount: interestOnly ? 0 : num(v.emi_amount) ?? 0,
        interest_only: interestOnly,
        renewal_date: interestOnly ? v.renewal_date || null : null,
        emi_day: day >= 1 && day <= 31 ? day : 5,
        tenure_months: interestOnly ? null : num(v.tenure_months),
        start_date: interestOnly ? v.start_date || null : sched ? isoOf(sched.start) : v.start_date || null,
        for_person_id: personId,
        friend_share: forFriend && shareMode === "fixed" ? share : null,
        friend_from_date: forFriend ? friendFrom : null,
        notes: v.notes.trim() || null,
      };
      if (!editing) for (const k of Object.keys(payload)) if (payload[k] === null) delete payload[k];
      if (editing) await mutate(`/api/loans/${row!.id}`, "PATCH", payload);
      else await mutate("/api/loans", "POST", payload);
      toast(editing ? "Loan updated" : "Loan added");
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const field = (label: ReactNode, input: ReactNode, opts: { hint?: ReactNode; wide?: boolean; id?: string } = {}) => (
    <div className={`field ${opts.wide ? "wide" : ""}`}>
      <label htmlFor={opts.id}>{label}</label>
      {input}
      {opts.hint && <span className="hint">{opts.hint}</span>}
    </div>
  );
  const text = (k: string, type = "text", extra: Record<string, unknown> = {}) => (
    <input id={`l-${k}`} className="input" type={type} inputMode={type === "number" ? "decimal" : undefined} value={v[k]} onChange={(e) => set(k, e.target.value)} {...extra} />
  );

  return (
    <Modal
      title={editing ? `Edit ${row?.name}` : "Add loan or EMI"}
      onClose={onClose}
      footer={
        <>
          <button className="btn" type="button" onClick={onClose}>Cancel</button>
          <button className="btn primary" type="submit" form="loan-form" disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Add loan"}</button>
        </>
      }
    >
      <form id="loan-form" onSubmit={submit} noValidate>
        <FormSection title="Loan">
          {field(<>Name<span className="neg"> *</span></>, text("name", "text", { placeholder: "e.g. Laptop for Vivek" }), { id: "l-name" })}
          {field("Lender / bank", text("lender"), { id: "l-lender" })}
          {field("Type", <select id="l-type" className="select" value={v.loan_type} onChange={(e) => set("loan_type", e.target.value)}>{LOAN_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>, { id: "l-type" })}
          {field("Status", <select id="l-status" className="select" value={v.status} onChange={(e) => set("status", e.target.value)}><option value="active">Active</option><option value="closed">Closed</option></select>, { id: "l-status" })}
        </FormSection>

        <FormSection title="How the EMI is paid">
          {field("Paid by", (
            <select id="l-mode" className="select" value={v.repayment_mode} onChange={(e) => set("repayment_mode", e.target.value)}>
              <option value="">— Not set —</option>
              {REPAYMENT_MODES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ), { id: "l-mode" })}
          {isCard
            ? field("Credit card", (
                <select id="l-card" className="select" value={v.card_id} onChange={(e) => set("card_id", e.target.value)}>
                  <option value="">Select…</option>
                  {(cards.data ?? []).filter((c) => !c.archived).map((c) => <option key={c.id} value={c.id}>{String(c.name)}{c.last4 ? ` •••• ${c.last4}` : ""}</option>)}
                </select>
              ), { id: "l-card", hint: !(cards.data ?? []).length ? "Add the card on the Credit Cards page first." : undefined })
            : field("Paid from account", (
                <select id="l-acc" className="select" value={v.account_id} onChange={(e) => set("account_id", e.target.value)}>
                  <option value="">— None —</option>
                  {(accounts.data ?? []).filter((a) => !a.archived).map((a) => <option key={a.id} value={a.id}>{String(a.name)}{a.institution ? ` · ${a.institution}` : ""}</option>)}
                </select>
              ), { id: "l-acc" })}
          {cardDay
            ? field("EMI due day", <div className="input" style={{ display: "flex", alignItems: "center" }}>Day {cardDay}</div>, { hint: "Card EMIs fall due with the card bill, on its due date." })
            : field("EMI day of month", text("emi_day", "number", { min: 1, max: 31, step: 1 }), { id: "l-emi_day", hint: isCard && card ? "This card has no due day saved. Add it on the Credit Cards page to use it here." : undefined })}
        </FormSection>

        <FormSection title="Amount and tenure">
          {field(<>Original principal (₹)<span className="neg"> *</span></>, text("principal", "number", { min: 0, step: "0.01" }), { id: "l-principal" })}
          {field(<>Outstanding principal (₹)<span className="neg"> *</span></>, text("outstanding_principal", "number", { min: 0, step: "0.01" }), { id: "l-outstanding_principal" })}
          <div className="field wide">
            <label className="flex" style={{ gap: 8 }}>
              <input type="checkbox" checked={interestOnly} onChange={(e) => setInterestOnly(e.target.checked)} disabled={isCard} />
              Interest only, renewed every year (like a gold loan)
            </label>
          </div>
          {field("Interest rate (% p.a.)", text("interest_rate", "number", { step: "0.01" }), { id: "l-interest_rate" })}
          {interestOnly && field("Next renewal date", text("renewal_date", "date"), { id: "l-renewal_date", hint: Number(v.outstanding_principal) > 0 && Number(v.interest_rate) > 0 ? <>About <strong>₹{Math.round(Number(v.outstanding_principal) * Number(v.interest_rate) / 100).toLocaleString("en-IN")}</strong> interest a year, due on this date. Paying more closes part of the loan.</> : "The year's interest falls due on this date" })}
          {!interestOnly && field("EMI (₹)", text("emi_amount", "number", { min: 0, step: "0.01" }), { id: "l-emi_amount" })}
          {!interestOnly && field("Tenure (months)", text("tenure_months", "number", { min: 1, step: 1 }), { id: "l-tenure_months", hint: "Total EMIs, e.g. 60 for 5 years" })}
          {interestOnly ? null : dateMode === "remaining"
            ? field("EMIs left (months)", text("remaining", "number", { min: 0, step: 1 }), {
                id: "l-remaining",
                hint: <>Include this month&apos;s EMI if it is not due yet. <button type="button" className="link-btn small" onClick={() => setDateMode("start")}>Enter start date instead</button></>,
              })
            : field("First EMI date", text("start_date", "date"), {
                id: "l-start_date",
                hint: <button type="button" className="link-btn small" onClick={() => setDateMode("remaining")}>Enter months left instead</button>,
              })}
          {!interestOnly && <div className="field wide">
            <span className="hint">
              {sched ? (
                <>
                  Started <strong>{fmtDate(isoOf(sched.start))}</strong> · ends <strong>{fmtDate(isoOf(sched.end))}</strong> ·{" "}
                  <strong>{sched.left} of {tenure}</strong> EMIs left{sched.next ? <> · next on <strong>{fmtDate(isoOf(sched.next))}</strong></> : null}
                </>
              ) : (
                "Enter the tenure and EMIs left to work out the start and end dates."
              )}
            </span>
          </div>}
        </FormSection>

        <FormSection title="Someone else repays this">
          <div className="field wide">
            <label className="check" htmlFor="l-friend" style={{ fontWeight: 500, color: "var(--text)" }}>
              <input id="l-friend" type="checkbox" checked={forFriend} onChange={(e) => setForFriend(e.target.checked)} />
              I took this loan / EMI for a friend or family member who pays me monthly
            </label>
          </div>
          {forFriend && (
            <>
              {field("Who repays you", (
                <select id="l-person" className="select" value={v.for_person_id} onChange={(e) => set("for_person_id", e.target.value)}>
                  <option value="">Select…</option>
                  {(people.data ?? []).filter((p) => !p.archived || String(p.id) === v.for_person_id).map((p) => <option key={p.id} value={p.id}>{String(p.name)}</option>)}
                  <option value={NEW_PERSON}>+ Add new person…</option>
                </select>
              ), { id: "l-person" })}
              {v.for_person_id === NEW_PERSON && field("New person's name", text("new_person"), { id: "l-new_person" })}
              {field("They pay you", (
                <select id="l-share" className="select" value={shareMode} onChange={(e) => setShareMode(e.target.value as "full" | "fixed")}>
                  <option value="full">The full EMI{emi ? ` (${inr(emi)})` : ""}</option>
                  <option value="fixed">A fixed amount each month</option>
                </select>
              ), { id: "l-share" })}
              {shareMode === "fixed" && field("Amount per month (₹)", text("friend_share", "number", { min: 0, step: "0.01" }), { id: "l-friend_share" })}
              <div className="field wide">
                <span className="hint">
                  {sched && friendName && share > 0 ? (
                    <>
                      <strong>{friendName}</strong> will show in People &amp; Settlements owing <strong>{inr(share * friendCount)}</strong> ({friendCount} × {inr(share)}), each due on or before the EMI{isCard ? " / card due" : ""} date. Marking their payment reduces it.
                    </>
                  ) : (
                    "They will owe this amount for each remaining EMI, due on or before each EMI date."
                  )}
                </span>
              </div>
            </>
          )}
        </FormSection>

        <FormSection>
          {field("Notes", <textarea id="l-notes" className="textarea" value={v.notes} onChange={(e) => set("notes", e.target.value)} />, { wide: true, id: "l-notes" })}
        </FormSection>
        {error && <div className="field-error" role="alert">{error}</div>}
      </form>
    </Modal>
  );
}

function countFrom(start: Date, tenure: number, day: number, fromISO: string): number {
  const from = parseISO(fromISO);
  let n = 0;
  for (let i = 0; i < tenure; i++) {
    const d = monthDay(start, i, day);
    if (d >= from || (d.getFullYear() === from.getFullYear() && d.getMonth() === from.getMonth())) n++;
  }
  return n;
}
