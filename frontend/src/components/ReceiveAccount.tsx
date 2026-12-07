"use client";
import { useEffect, useState } from "react";
import { useApi } from "@/lib/api";
import type { Row } from "@/lib/types";

const KEY = "kosh.receiveAccount";

/**
 * "Received into which account?" for friends' repayments (v29.9). The chosen
 * account's balance goes up; the repayment still isn't counted as income.
 */
export function useReceiveAccount() {
  const accounts = useApi<Row[]>("/api/accounts").data;
  const [value, setValue] = useState("");
  useEffect(() => {
    if (value || !accounts) return;
    let last = "";
    try {
      last = window.localStorage.getItem(KEY) ?? "";
    } catch {
      /* ignore */
    }
    const live = accounts.filter((a) => !a.archived && ["savings", "current", "cash", "wallet"].includes(String(a.kind)));
    if (last && live.some((a) => String(a.id) === last)) setValue(last);
    else if (live[0]) setValue(String(live[0].id));
  }, [accounts, value]);
  const remember = () => {
    try {
      window.localStorage.setItem(KEY, value);
    } catch {
      /* ignore */
    }
  };
  const live = (accounts ?? []).filter((a) => !a.archived && ["savings", "current", "cash", "wallet"].includes(String(a.kind)));
  const element = (
    <div className="field" style={{ marginTop: 10 }}>
      <label htmlFor="recv-acct">Received into</label>
      <select id="recv-acct" className="input" value={value} onChange={(e) => setValue(e.target.value)}>
        <option value="">Not into a tracked account</option>
        {live.map((a) => (
          <option key={String(a.id)} value={String(a.id)}>{String(a.name)}</option>
        ))}
      </select>
      <span className="muted small">That account&apos;s balance goes up. A repayment is not income, so cash flow doesn&apos;t change.</span>
    </div>
  );
  return { accountId: value ? Number(value) : null, element, remember };
}
