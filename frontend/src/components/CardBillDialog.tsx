"use client";
import { useReceiveAccount } from "./ReceiveAccount";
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
 * A credit card bill also lowers the card outstanding, and can mark the EMIs on
 * it and the friends who repay them. Everything is saved together, or nothing is.
 */
export function CardBillDialog({ ob, onClose }: { ob: Obligation; onClose: () => void }) {
  const isCard = ob.source === "card";
  const items = useApi<BillItem[]>(isCard ? `/api/credit-cards/${ob.source_id}/bill-items?due_date=${ob.due_date}` : null);
  const accounts = useApi<Row[]>("/api/accounts");
  const [paidOn, setPaidOn] = useState(todayISO());
  const [amount, setAmount] = useState(String(ob.amount ?? ""));
  // A premium or bill set up as charged to a card defaults to that card.
  const canUseCard = ob.source === "insurance" || ob.source === "recurring";
  const [accountId, setAccountId] = useState<string>(() => (canUseCard && ob.pay_card_id ? `c:${ob.pay_card_id}` : lastAccount()));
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
  const [friends, setFriends] = useState<Record<number, boolean>>({});
  const recvAcct = useReceiveAccount();
  const [emis, setEmis] = useState<Record<number, boolean>>({});
  const [interest, setInterest] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const list = items.data ?? [];
    setFriends(Object.fromEntries(list.filter((i) => i.friend_due_date).map((i) => [i.loan_id, true])));
    setEmis(Object.fromEntries(list.filter((i) => i.emi_due_date && !i.emi_already_paid).map((i) => [i.loan_id, true])));
    setInterest(Object.fromEntries(list.map((i) => [i.loan_id, String(i.estimated_interest)])));
  }, [items.data]);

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
        friend_loan_ids: Object.entries(friends).filter(([, on]) => on).map(([id]) => Number(id)),
        friend_account_id: recvAcct.accountId,
        emi_payments: Object.entries(emis)
          .filter(([, on]) => on)
          .map(([id]) => ({ loan_id: Number(id), interest_component: Number(interest[Number(id)] || 0) })),
      });
      toast("Card bill marked paid");
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const list = items.data ?? [];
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
      {isCard && !items.loading && !list.length && <p className="muted small">No EMIs on this card fall in this bill.</p>}
      {!!list.length && (
        <>
          <h4 style={{ margin: "16px 0 0" }}>EMIs on this bill</h4>
          <div className="bill-list">
            {list.map((i) => (
              <div className="bill-item" key={i.loan_id}>
                <strong>{i.loan_name} · {inr(i.emi_amount)}</strong>
                {i.emi_due_date && !i.emi_already_paid && (
                  <>
                    <label className="check">
                      <input type="checkbox" checked={!!emis[i.loan_id]} onChange={(e) => setEmis((s) => ({ ...s, [i.loan_id]: e.target.checked }))} />
                      Mark this EMI paid (lowers the outstanding principal)
                    </label>
                    {emis[i.loan_id] && (
                      <div className="flex wrap small" style={{ gap: 8, alignItems: "center", paddingLeft: 24 }}>
                        <span className="muted">Interest in this EMI (₹)</span>
                        <input className="input" type="number" step="0.01" min={0} value={interest[i.loan_id] ?? ""} onChange={(e) => setInterest((s) => ({ ...s, [i.loan_id]: e.target.value }))} aria-label={`Interest in ${i.loan_name} EMI`} />
                        <span className="muted">{i.interest_rate ? `Estimate at ${i.interest_rate}%. Use the figure on your card statement.` : "From your card statement (0 for no-cost EMI)."}</span>
                      </div>
                    )}
                  </>
                )}
                {i.emi_already_paid && <span className="small muted">EMI for this month is already marked paid.</span>}
                {i.friend_due_date && (
                  <label className="check">
                    <input type="checkbox" checked={!!friends[i.loan_id]} onChange={(e) => setFriends((s) => ({ ...s, [i.loan_id]: e.target.checked }))} />
                    <span>
                      <strong>{i.person_name}</strong> paid me {inr(i.friend_amount)} (due {fmtDate(i.friend_due_date)}). Untick if they haven&apos;t paid yet.
                    </span>
                  </label>
                )}
              </div>
            ))}
          </div>
          {Object.values(friends).some(Boolean) && recvAcct.element}
        </>
      )}
      {error && <div className="field-error mt-1">{error}</div>}
    </Modal>
  );
}
