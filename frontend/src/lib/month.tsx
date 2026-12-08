"use client";
import { useCallback, useEffect, useState } from "react";
import { fmtMonth, monthKey, shiftMonth } from "./format";

/**
 * One month for the whole app (v29.9): change it on any page and every page
 * that shows a month follows. Kept for the browser session only, so a new day
 * opens on the current month.
 */
const KEY = "kosh.month";
const EVT = "kosh:month";

function read(): string {
  try {
    const v = window.sessionStorage.getItem(KEY);
    if (v && /^\d{4}-\d{2}$/.test(v)) return v;
  } catch {
    /* storage unavailable */
  }
  return monthKey();
}

export function useGlobalMonth(): [string, (m: string) => void] {
  const [month, setLocal] = useState<string>(() => (typeof window === "undefined" ? monthKey() : read()));
  useEffect(() => {
    const on = () => setLocal(read());
    window.addEventListener(EVT, on);
    return () => window.removeEventListener(EVT, on);
  }, []);
  const set = useCallback((m: string) => {
    try {
      window.sessionStorage.setItem(KEY, m);
    } catch {
      /* ignore */
    }
    setLocal(m);
    window.dispatchEvent(new Event(EVT));
  }, []);
  return [month, set];
}

export function MonthPicker({ month, onChange, className, futureMonths = 0 }: { month: string; onChange: (m: string) => void; className?: string; futureMonths?: number }) {
  const current = monthKey();
  const last = shiftMonth(current, futureMonths);
  return (
    <div className={`flex month-picker ${className ?? ""}`} role="group" aria-label="Month">
      <button className="btn sm" onClick={() => onChange(shiftMonth(month, -1))} aria-label="Previous month">‹</button>
      <strong key={month} className="month-flip" style={{ minWidth: 120, textAlign: "center" }}>{fmtMonth(month, true)}</strong>
      <button className="btn sm" onClick={() => onChange(shiftMonth(month, 1))} aria-label="Next month" disabled={month >= last}>›</button>
      {month !== current && (
        <button className="btn sm ghost" onClick={() => onChange(current)}>This month</button>
      )}
    </div>
  );
}
