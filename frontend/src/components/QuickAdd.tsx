"use client";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Check, PiggyBank, Users, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, mutate, useApi } from "@/lib/api";
import type { SalarySetting } from "@/lib/money";
import { todayISO } from "@/lib/format";
import type { Row } from "@/lib/types";
import { toast } from "./Toast";
import { SlideIndicator, useActiveIndicator, useClosing, useSwipeDown } from "@/lib/motion";

type Kind = "expense" | "income" | "investment" | "transfer" | "people";
const KINDS: { value: Kind; label: string; icon: typeof ArrowUpRight }[] = [
  { value: "expense", label: "Expense", icon: ArrowUpRight },
  { value: "income", label: "Income", icon: ArrowDownLeft },
  { value: "investment", label: "Invest", icon: PiggyBank },
  { value: "transfer", label: "Transfer", icon: ArrowLeftRight },
  { value: "people", label: "Owe / lend", icon: Users },
];
type PeopleKind = "borrowed" | "lent" | "settlement_paid" | "settlement_received";
const PEOPLE_KINDS: { value: PeopleKind; label: string; hint: string }[] = [
  { value: "borrowed", label: "I owe", hint: "You borrowed, or they paid for something of yours" },
  { value: "lent", label: "They owe me", hint: "You lent money or paid for them" },
  { value: "settlement_paid", label: "I paid back", hint: "You repaid what you owed" },
  { value: "settlement_received", label: "They paid me", hint: "They repaid you" },
];

const LS_LAST_ACCOUNT = "myfinance.v29.quickAddAccount";

type Method = "upi" | "card" | "cash" | "netbanking" | "person";
const METHODS: { value: Method; label: string }[] = [
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "cash", label: "Cash" },
  { value: "netbanking", label: "Bank" },
  { value: "person", label: "Someone's money" },
];

/** Mobile-first bottom sheet for recording a transaction in a few taps. */
export function QuickAdd({ onClose }: { onClose: () => void }) {
  const cats = useApi<Row[]>("/api/categories");
  const accounts = useApi<Row[]>("/api/accounts");
  const recent = useApi<Row[]>("/api/transactions");
  const cards = useApi<Row[]>("/api/credit-cards");
  const people = useApi<Row[]>("/api/people");
  const salary = useApi<SalarySetting>("/api/settings/salary").data;
  const [method, setMethod] = useState<Method | null>(null);
  const [card, setCard] = useState("");
  const [split, setSplit] = useState(false);
  const [person, setPerson] = useState("");
  const [theirShare, setTheirShare] = useState("");
  const [suggested, setSuggested] = useState<string | null>(null);
  const [funder, setFunder] = useState("");
  const [peopleKind, setPeopleKind] = useState<PeopleKind>("borrowed");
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
  const cashWallet = liveAccounts.find((a) => a.kind === "cash");
  const liveCards = (cards.data ?? []).filter((c) => !c.archived);

  // Suggest a category from the shop / payee name (your rules first, then common shops).
  useEffect(() => {
    if (category || description.trim().length < 3 || (kind !== "expense" && kind !== "income")) {
      setSuggested(null);
      return;
    }
    const t = setTimeout(() => {
      api<{ category: string | null }>(`/api/categorise?text=${encodeURIComponent(description.trim())}&txn_type=${kind}`)
        .then((r) => setSuggested(r.category))
        .catch(() => setSuggested(null));
    }, 350);
    return () => clearTimeout(t);
  }, [description, category, kind]);

  const pickMethod = (m: Method) => {
    const next = method === m ? null : m;
    setMethod(next);
    if (next === "cash" && cashWallet) setAccount(String(cashWallet.id));
  };

  const createCashWallet = async () => {
    try {
      const a = await mutate<Row>("/api/accounts", "POST", { name: "Cash wallet", kind: "cash", current_balance: 0, balance_as_of: todayISO(), include_in_networth: true, notes: "Cash in hand. Set the real amount on Accounts; ATM withdrawals are transfers into this wallet." });
      setAccount(String(a.id));
      toast("Cash wallet added. Set how much cash you have on Accounts.");
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const save = async (again: boolean) => {
    setError(null);
    const amt = Number(amount);
    if (!(amt > 0)) return setError("Enter an amount greater than zero");
    if (kind === "people") {
      if (!person) return setError("Pick the person");
      setBusy(true);
      try {
        await mutate("/api/person-entries", "POST", {
          person_id: Number(person),
          entry_date: date,
          kind: peopleKind,
          amount: Math.round(amt * 100) / 100,
          description: description.trim() || null,
          account_id: account ? Number(account) : null,
        });
        const who = people.data?.find((p) => String(p.id) === person)?.name ?? "them";
        toast(`${PEOPLE_KINDS.find((k) => k.value === peopleKind)!.label}: ₹${amt.toLocaleString("en-IN")} · ${who}`);
        if (again) {
          setAmount("");
          setDescription("");
          amountRef.current?.focus();
        } else close();
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
      return;
    }
    const byPerson = (kind === "expense" || kind === "investment") && method === "person";
    if (byPerson && !funder) return setError("Pick whose money paid for this");
    if (kind === "transfer" && !toAccount) return setError("Choose the account the money went to");
    if (kind === "transfer" && toAccount === account) return setError("Choose two different accounts");
    const onCard = kind !== "transfer" && kind !== "income" && method === "card";
    if (onCard && !card) return setError("Pick the card you paid with");
    const share = split && kind === "expense" ? Math.round(Number(theirShare || amt / 2) * 100) / 100 : 0;
    if (split && kind === "expense") {
      if (!person) return setError("Pick who you paid for");
      if (!(share > 0) || share > amt) return setError("Their share must be more than zero and not above the total");
    }
    const cat = kind === "transfer" ? (toAccount && liveAccounts.find((a) => String(a.id) === toAccount)?.kind === "cash" ? "Cash withdrawal" : "Account transfer") : category ?? suggested;
    const base = {
      txn_date: date,
      txn_type: kind,
      description: description.trim() || cat || KINDS.find((k) => k.value === kind)!.label,
      category: cat,
      payee: kind === "expense" || kind === "income" ? description.trim() || null : null,
      payment_method: kind === "transfer" || method === "person" ? null : method,
      funded_by_person_id: byPerson ? Number(funder) : null,
      account_id: onCard || byPerson ? null : account ? Number(account) : null,
      card_id: onCard ? Number(card) : null,
      to_account_id: kind === "transfer" && toAccount ? Number(toAccount) : null,
      source: "quick_add",
    };
    setBusy(true);
    try {
      const mine = Math.round((amt - share) * 100) / 100;
      if (mine > 0)
        await mutate("/api/transactions", "POST", { ...base, amount: mine, scope: kind === "expense" && shared ? "shared" : "personal" });
      if (share > 0)
        await mutate("/api/transactions", "POST", {
          ...base,
          amount: share,
          scope: "for_person",
          person_id: Number(person),
          description: `${base.description} (${people.data?.find((p) => String(p.id) === person)?.name ?? "friend"}'s share)`,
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
        setSplit(false);
        setTheirShare("");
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

        {kind === "income" && salary?.usual_amount ? (
          <div className="qa-extra">
            <button type="button" className="chip" onClick={() => { setAmount(String(salary.usual_amount)); setCategory("Salary"); setDescription("Salary"); }}>
              Salary ₹{Number(salary.usual_amount).toLocaleString("en-IN")} · change if different
            </button>
          </div>
        ) : null}
        {kind === "people" && (
          <>
            <div className="qa-extra" role="group" aria-label="What happened">
              {PEOPLE_KINDS.map((k) => (
                <button key={k.value} type="button" className={`chip ${peopleKind === k.value ? "on" : ""}`} onClick={() => setPeopleKind(k.value)}>
                  {k.label}
                </button>
              ))}
            </div>
            <div className="qa-hint">{PEOPLE_KINDS.find((k) => k.value === peopleKind)!.hint}. Shows on People &amp; Settlements; it is not income or spending.</div>
            <select className="select" value={person} onChange={(e) => setPerson(e.target.value)} aria-label="Person">
              <option value="">Who…</option>
              {(people.data ?? []).filter((p) => !p.archived).map((p) => (
                <option key={String(p.id)} value={String(p.id)}>{String(p.name)}</option>
              ))}
            </select>
          </>
        )}
        {kind !== "transfer" && kind !== "people" && (
          <div className="chip-row" aria-label="Category">
            {chips.map((c) => (
              <button key={c} type="button" className={`chip ${category === c ? "on" : ""}`} onClick={() => setCategory(category === c ? null : c)}>
                {c}
              </button>
            ))}
          </div>
        )}

        <div className="sheet-fields">
          <input className="input" placeholder={kind === "expense" ? "Paid to (shop, app, person)" : kind === "income" ? "From (employer, person)" : kind === "people" ? "What for (optional)" : "Note (optional)"} value={description} onChange={(e) => setDescription(e.target.value)} aria-label="Description" />
          {suggested && !category && (
            <div className="qa-hint">
              Category: <button type="button" className="chip on" onClick={() => setCategory(suggested)}>{suggested}</button> (from the name; tap another above to change)
            </div>
          )}
          {kind !== "transfer" && kind !== "people" && (
            <div className="qa-extra" role="group" aria-label="Paid by">
              {METHODS.filter((m) => (kind === "expense" || m.value !== "card") && (kind !== "income" || m.value !== "person")).map((m) => (
                <button key={m.value} type="button" className={`chip ${method === m.value ? "on" : ""}`} onClick={() => pickMethod(m.value)}>
                  {m.label}
                </button>
              ))}
            </div>
          )}
          {method === "person" && (kind === "expense" || kind === "investment") && (
            <div className="qa-hint">Counted as your spending, but no account of yours goes down. The amount is added to what you owe them on People &amp; Settlements.</div>
          )}
          {method === "cash" && !cashWallet && kind !== "transfer" && (
            <div className="qa-hint">
              No Cash wallet yet. <button type="button" className="btn sm" onClick={createCashWallet}>Add a Cash wallet</button> so cash spends come out of it, and ATM withdrawals are transfers into it.
            </div>
          )}
          <div className="sheet-grid">
            {method === "person" && (kind === "expense" || kind === "investment") ? (
              <select className="select" value={funder} onChange={(e) => setFunder(e.target.value)} aria-label="Whose money">
                <option value="">Whose money…</option>
                {(people.data ?? []).filter((p) => !p.archived).map((p) => (
                  <option key={String(p.id)} value={String(p.id)}>{String(p.name)}</option>
                ))}
              </select>
            ) : method === "card" && kind === "expense" ? (
              <select className="select" value={card} onChange={(e) => setCard(e.target.value)} aria-label="Card">
                <option value="">Which card…</option>
                {liveCards.map((c) => (
                  <option key={String(c.id)} value={String(c.id)}>{String(c.name)}</option>
                ))}
              </select>
            ) : (
            <select className="select" value={account} onChange={(e) => setAccount(e.target.value)} aria-label={kind === "transfer" ? "From account" : "Account"}>
              <option value="">{kind === "transfer" ? "From account…" : kind === "people" ? "Bank account (optional)" : "Account (optional)"}</option>
              {liveAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {String(a.name)}
                </option>
              ))}
            </select>
            )}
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
          {kind === "expense" && (
            <label className="check">
              <input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} /> Split with, or paid for, a friend
            </label>
          )}
          {split && kind === "expense" && (
            <>
              <div className="qa-split">
                <select className="select" value={person} onChange={(e) => setPerson(e.target.value)} aria-label="Friend">
                  <option value="">Who…</option>
                  {(people.data ?? []).filter((p) => !p.archived).map((p) => (
                    <option key={String(p.id)} value={String(p.id)}>{String(p.name)}</option>
                  ))}
                </select>
                <input className="input" type="number" inputMode="decimal" placeholder={amount ? `Their share (${Number(amount) / 2})` : "Their share"} value={theirShare} onChange={(e) => setTheirShare(e.target.value)} aria-label="Their share" />
              </div>
              <div className="qa-hint">Their share is money they owe you (People &amp; Settlements), not your spending. Enter the full amount as their share if you paid only for them.</div>
            </>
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
