"use client";
import { useEffect, useState } from "react";
import { Modal } from "@/components/forms";
import { toast } from "@/components/Toast";
import { mutate, useApi } from "@/lib/api";
import { fmtDate, inr, todayISO } from "@/lib/format";
import type { BillItem, Obligation } from "@/lib/types";

/**
 * Mark a credit card bill paid together with the EMIs on it and the friends
 * who repay those EMIs. Everything is saved in one step, or nothing is.
 */
export function CardBillDialog({ ob, onClose }: { ob: Obligation; onClose: () => void }) {
  const items = useApi<BillItem[]>(`/api/credit-cards/${ob.source_id}/bill-items?due_date=${ob.due_date}`);
  const [paidOn, setPaidOn] = useState(todayISO());
  const [friends, setFriends] = useState<Record<number, boolean>>({});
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
    setBusy(true);
    try {
      await mutate(`/api/credit-cards/${ob.source_id}/bill-paid`, "POST", {
        due_date: ob.due_date,
        paid_on: paidOn,
        friend_loan_ids: Object.entries(friends).filter(([, on]) => on).map(([id]) => Number(id)),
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
  return (
    <Modal
      title={`Mark paid · ${ob.description}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || items.loading} onClick={submit}>{busy ? "Saving…" : "Mark paid"}</button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field">
          <label htmlFor="cb-date">Paid on</label>
          <input id="cb-date" className="input" type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </div>
        <div className="field">
          <label>Bill due</label>
          <div className="input" style={{ display: "flex", alignItems: "center" }}>{fmtDate(ob.due_date)} · {inr(ob.amount)}</div>
        </div>
      </div>
      {items.loading && <p className="muted small">Loading EMIs on this card…</p>}
      {!items.loading && !list.length && <p className="muted small">No EMIs on this card fall in this bill.</p>}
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
        </>
      )}
      {error && <div className="field-error mt-1">{error}</div>}
    </Modal>
  );
}
