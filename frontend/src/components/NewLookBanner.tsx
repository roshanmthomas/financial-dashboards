"use client";
import { Palette, X } from "lucide-react";
import { useEffect, useState } from "react";
import { THEMES, usePrefs } from "@/lib/prefs";

const KEY = "kosh.newlook.v2930";

/** One-time card after the v29.30 update: says the glass look is on, in dark or light. */
const OFFER = THEMES.filter((t) => t.value === "glass" || t.value === "glass-light");

export function NewLookBanner() {
  const [prefs, update] = usePrefs();
  const [show, setShow] = useState(false);
  useEffect(() => {
    try { setShow(localStorage.getItem(KEY) !== "done"); } catch { /* private mode */ }
  }, []);
  if (!show) return null;
  const close = () => {
    try { localStorage.setItem(KEY, "done"); } catch { /* ignore */ }
    setShow(false);
  };
  return (
    <div className="newlook" role="region" aria-label="New look">
      <Palette size={16} aria-hidden className="newlook-icon" />
      <div className="newlook-text">
        <strong>New: the glass look, dark and light.</strong> Your earlier look is still in Settings, under Preferences.
      </div>
      <div className="newlook-opts">
        {OFFER.map((t) => (
          <button key={t.value} type="button" className={`newlook-opt ${prefs.theme === t.value ? "on" : ""}`} onClick={() => update({ theme: t.value })} aria-pressed={prefs.theme === t.value}>
            <span className="theme-swatch" aria-hidden>{t.swatch.map((c) => <i key={c} style={{ background: c }} />)}</span>
            {t.label}
          </button>
        ))}
      </div>
      <button type="button" className="icon-btn newlook-close" aria-label="Close" onClick={close}><X size={15} /></button>
    </div>
  );
}
