"use client";
import { useEffect, useState } from "react";
import { Modal } from "@/components/forms";
import { toast } from "@/components/Toast";
import { mutate, useApi } from "@/lib/api";
import { fmtDate, inr, todayISO } from "@/lib/format";
import type { BillItem, LoanRow, Obligation, Row } from "@/lib/types";

const ACCOUNT_KEY = "myfinance.v29.payFromAccount";
function lastAccount(): string {
  try {
    return localStorage.getItem(ACCOUNT_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Sources whose payment moves money that Kosh tracks (cash flow, balances, People). */
export const PAYABLE_SOURCES = ["card", "loan", "insurance", "recurring", "repayment", "sip", "rd"];

/**
 * Mark a scheduled payment paid and record the money it moved, in one step.
 * A credit card bill also lowers the card outstanding and marks the EMIs on it.
 * Everything is saved together, or nothing is.
 */
export function CardBillDialog({ ob, onClose }: { ob: Obligation; onClose: () => void }) {
  const isCard = ob.source === "card";
  const items = useApi<BillItem[]>(isCard ? `/api/credit-cards/${ob.source_id}/bill-items?due_date=${ob.due_date}` : null);
  const accounts = useApi<Row[]>("/api/accounts");
  const [paidOn, setPaidOn] = useState(todayISO());
  const [amount, setAmount] = useState(String(ob.amount ?? ""));
  // A premium or bill set up as charged to a card defaults to that card.
  const canUseCard = ob.source === "insurance" || ob.source === "recurring";
  const [accountId, setAccountId] = useState<string>(() => (canUseCard && ob.pay_card_id ? `c:${ob.pay_card_id}` : ob.pay_account_id ? String(ob.pay_account_id) : lastAccount()));
  const cards = useApi<Row[]>(canUseCard ? "/api/credit-cards" : null);
  const onCard = accountId.startsWith("c:");
  // Default to the last account paid from, else the first bank account, so that
  // a payment lowers a balance and net worth stays right.
  useEffect(() => {
    if (accountId || !accounts.data) return;
    const bank = accounts.data.find((a) => !a.archived && ["savings", "current"].includes(String(a.kind)));
    if (bank) setAccountId(String(bank.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accounts.data]);
  const isLoan = ob.source === "loan";
  const loans = useApi<LoanRow[]>(isLoan ? "/api/analytics/loans" : null);
  const loan = (loans.data ?? []).find((l) => l.id === ob.source_id);
  const [loanInterest, setLoanInterest] = useState("");
  useEffect(() => {
    if (!loan) return;
    if (loan.account_id && !accountId) setAccountId(String(loan.account_id));
    setLoanInterest(String(Math.min(Math.round((loan.outstanding_principal * (loan.interest_rate ?? 0)) / 12) / 100, loan.emi_amount)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loan?.id]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const list = items.data ?? [];
  const submit = async () => {
    setError(null);
    const amt = Number(amount);
    if (!(amt > 0)) return setError("Enter the amount paid");
    setBusy(true);
    try {
      try {
        if (!onCard) localStorage.setItem(ACCOUNT_KEY, accountId);
      } catch {
        /* storage unavailable */
      }
      const account = accountId && !onCard ? Number(accountId) : null;
      const cardId = onCard ? Number(accountId.slice(2)) : null;
      if (!isCard) {
        await mutate("/api/obligations/mark", "POST", {
          source: ob.source, source_id: ob.source_id, due_date: ob.due_date, status: "paid",
          paid_on: paidOn, amount: amt, account_id: account, ...(cardId ? { card_id: cardId } : {}),
          ...(isLoan ? { interest_component: Number(loanInterest || 0) } : {}),
        });
        toast("Marked paid");
        onClose();
        return;
      }
      await mutate(`/api/credit-cards/${ob.source_id}/bill-paid`, "POST", {
        due_date: ob.due_date,
        paid_on: paidOn,
        amount: amt,
        from_account_id: account,
      });
      toast(list.length ? "Card bill and its EMIs marked paid" : "Card bill marked paid");
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const liveAccounts = (accounts.data ?? []).filter((a) => !a.archived);
  const effect = isCard
    ? "Lowers the card outstanding"
    : isLoan
      ? "Lowers the loan's outstanding principal, adds the EMI to cash flow"
    : ob.source === "sip" || ob.source === "rd"
      ? "Adds it to this month's investments"
    : ob.source === "repayment"
      ? "Records the repayment in People"
      : "Adds it to this month's cash flow";
  return (
    <Modal
      title={`Mark paid · ${ob.description}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || (isCard && items.loading)} onClick={submit}>{busy ? "Saving…" : "Mark paid"}</button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field">
          <label htmlFor="cb-date">Paid on</label>
          <input id="cb-date" className="input" type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </div>
        <div className="field">
          <label>Due</label>
          <div className="input" style={{ display: "flex", alignItems: "center" }}>{fmtDate(ob.due_date)} · {inr(ob.amount)}</div>
        </div>
        <div className="field">
          <label htmlFor="cb-amt">Amount paid (₹)</label>
          <input id="cb-amt" className="input" type="number" step="0.01" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="cb-acct">Paid from</label>
          <select id="cb-acct" className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">Not from a tracked account</option>
            {liveAccounts.map((a) => (
              <option key={a.id} value={String(a.id)}>{String(a.name)}</option>
            ))}
            {canUseCard && (cards.data ?? []).some((c) => !c.archived) && (
              <optgroup label="Charged to a credit card">
                {(cards.data ?? []).filter((c) => !c.archived).map((c) => (
                  <option key={`c${c.id}`} value={`c:${c.id}`}>{String(c.name)}</option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
      </div>
      {isLoan && (
        <div className="field" style={{ marginTop: 8 }}>
          <label htmlFor="cb-int">Interest in this EMI (₹)</label>
          <input id="cb-int" className="input" type="number" step="0.01" min={0} value={loanInterest} onChange={(e) => setLoanInterest(e.target.value)} />
          <span className="muted small">{loan?.interest_rate ? `Estimate at ${loan.interest_rate}% on ${inr(loan.outstanding_principal)}. Use the figure on your loan statement if you have it.` : "From your loan statement. The rest of the EMI lowers the principal."}</span>
        </div>
      )}
      {!accountId && (
        <p className="small" style={{ margin: "8px 0 0", color: "var(--warning)" }}>
          No account is picked, so no balance goes down. If this money left one of your accounts, pick it so net worth stays right.
        </p>
      )}
      <p className="muted small" style={{ margin: "8px 0 0" }}>
        {effect}{onCard ? ", adds it to that card's outstanding (the card bill pays it later, so it is counted once)" : accountId ? ", lowers the balance of the account it was paid from" : ""}, and updates net worth and every page that shows these figures.
      </p>
      {isCard && items.loading && <p className="muted small">Loading EMIs on this card…</p>}
      {!!list.length && (
        <p className="small" style={{ margin: "10px 0 0" }}>
          <b>EMIs inside this bill are marked paid too:</b> {list.map((i) => `${i.loan_name} ${inr(i.emi_amount)}`).join(", ")}. When someone pays you their share, mark it on the People page.
        </p>
      )}
      {error && <div className="field-error mt-1">{error}</div>}
    </Modal>
  );
}
