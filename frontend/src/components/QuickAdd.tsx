"use client";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Check, PiggyBank, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { mutate, useApi } from "@/lib/api";
import { todayISO } from "@/lib/format";
import type { Row } from "@/lib/types";
import { toast } from "./Toast";
import { SlideIndicator, useActiveIndicator, useClosing, useSwipeDown } from "@/lib/motion";

type Kind = "expense" | "income" | "investment" | "transfer";
const KINDS: { value: Kind; label: string; icon: typeof ArrowUpRight }[] = [
  { value: "expense", label: "Expense", icon: ArrowUpRight },
  { value: "income", label: "Income", icon: ArrowDownLeft },
  { value: "investment", label: "Invest", icon: PiggyBank },
  { value: "transfer", label: "Transfer", icon: ArrowLeftRight },
];

const LS_LAST_ACCOUNT = "myfinance.v29.quickAddAccount";

/** Mobile-first bottom sheet for recording a transaction in a few taps. */
export function QuickAdd({ onClose }: { onClose: () => void }) {
  const cats = useApi<Row[]>("/api/categories");
  const accounts = useApi<Row[]>("/api/accounts");
  const recent = useApi<Row[]>("/api/transactions");
  const [kind, setKind] = useState<Kind>("expense");
  const [kindRef, kindBox] = useActiveIndicator<HTMLDivElement>(kind);
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [account, setAccount] = useState<string>("");
  const [toAccount, setToAccount] = useState<string>("");
  const [shared, setShared] = useState(false);
  const [date, setDate] = useState(todayISO());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);

  const { closing, close } = useClosing(onClose);
  const sheetRef = useRef<HTMLDivElement>(null);
  const swipe = useSwipeDown(sheetRef, onClose);

  useEffect(() => {
    amountRef.current?.focus({ preventScroll: true });
    try {
      const last = window.localStorage.getItem(LS_LAST_ACCOUNT);
      if (last) setAccount(last);
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [close]);

  // Most-used categories first, from your own history.
  const chips = useMemo(() => {
    const all = (cats.data ?? []).filter((c) => c.kind === kind && !c.archived).map((c) => String(c.name));
    const freq = new Map<string, number>();
    (recent.data ?? []).forEach((t) => {
      if (t.txn_type === kind && t.category) freq.set(String(t.category), (freq.get(String(t.category)) ?? 0) + 1);
    });
    return all.sort((a, b) => (freq.get(b) ?? 0) - (freq.get(a) ?? 0));
  }, [cats.data, recent.data, kind]);

  const liveAccounts = (accounts.data ?? []).filter((a) => !a.archived);

  const save = async (again: boolean) => {
    setError(null);
    const amt = Number(amount);
    if (!(amt > 0)) return setError("Enter an amount greater than zero");
    if (kind === "transfer" && !toAccount) return setError("Choose the account the money went to");
    if (kind === "transfer" && toAccount === account) return setError("Choose two different accounts");
    setBusy(true);
    try {
      await mutate("/api/transactions", "POST", {
        txn_date: date,
        txn_type: kind,
        amount: Math.round(amt * 100) / 100,
        description: description.trim() || category || KINDS.find((k) => k.value === kind)!.label,
        category: kind === "transfer" ? "Account transfer" : category,
        scope: kind === "expense" && shared ? "shared" : "personal",
        account_id: account ? Number(account) : null,
        to_account_id: kind === "transfer" && toAccount ? Number(toAccount) : null,
        source: "quick_add",
      });
      try {
        if (account) window.localStorage.setItem(LS_LAST_ACCOUNT, account);
      } catch {
        /* ignore */
      }
      toast(`${KINDS.find((k) => k.value === kind)!.label} of ₹${amt.toLocaleString("en-IN")} saved`);
      if (again) {
        setAmount("");
        setDescription("");
        setCategory(null);
        amountRef.current?.focus();
      } else close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`sheet-backdrop ${closing ? "closing" : ""}`} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Quick add" ref={sheetRef}>
        <div className="sheet-grip" aria-hidden {...swipe} />
        <div className="sheet-head" {...swipe}>
          <h3>Quick add</h3>
          <button className="btn ghost icon sm" onClick={close} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="kind-tabs has-ind" role="tablist" ref={kindRef}>
          <SlideIndicator box={kindBox} className="ind-card" />
          {KINDS.map((k) => {
            const Icon = k.icon;
            return (
              <button
                key={k.value}
                role="tab"
                aria-selected={kind === k.value}
                className={`kind-tab ${k.value} ${kind === k.value ? "on" : ""}`}
                onClick={() => {
                  setKind(k.value);
                  setCategory(null);
                }}
              >
                <Icon size={16} />
                {k.label}
              </button>
            );
          })}
        </div>

        <label className={`amount-field ${kind}`}>
          <span>₹</span>
          <input
            ref={amountRef}
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0"
            placeholder="0"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-label="Amount in rupees"
          />
        </label>

        {kind !== "transfer" && (
          <div className="chip-row" aria-label="Category">
            {chips.map((c) => (
              <button key={c} type="button" className={`chip ${category === c ? "on" : ""}`} onClick={() => setCategory(category === c ? null : c)}>
                {c}
              </button>
            ))}
          </div>
        )}

        <div className="sheet-fields">
          <input className="input" placeholder="Note (optional)" value={description} onChange={(e) => setDescription(e.target.value)} aria-label="Description" />
          <div className="sheet-grid">
            <select className="select" value={account} onChange={(e) => setAccount(e.target.value)} aria-label={kind === "transfer" ? "From account" : "Account"}>
              <option value="">{kind === "transfer" ? "From account…" : "Account (optional)"}</option>
              {liveAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {String(a.name)}
                </option>
              ))}
            </select>
            {kind === "transfer" ? (
              <select className="select" value={toAccount} onChange={(e) => setToAccount(e.target.value)} aria-label="To account">
                <option value="">To account…</option>
                {liveAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {String(a.name)}
                  </option>
                ))}
              </select>
            ) : (
              <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" />
            )}
          </div>
          {kind === "transfer" && <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Date" />}
          {kind === "expense" && (
            <label className="check">
              <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} /> Shared / household expense
            </label>
          )}
        </div>

        {error && <div className="field-error" role="alert">{error}</div>}

        <div className="sheet-actions">
          <button className="btn" disabled={busy} onClick={() => save(true)}>
            Save &amp; add another
          </button>
          <button className="btn primary lg" disabled={busy} onClick={() => save(false)}>
            <Check size={17} /> {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
