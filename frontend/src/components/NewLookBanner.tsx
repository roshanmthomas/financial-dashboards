"use client";
import { Palette, X } from "lucide-react";
import { useEffect, useState } from "react";
import { THEMES, usePrefs } from "@/lib/prefs";

const KEY = "kosh.newlook.v2927";

/** One-time card after the v29.27 update: offers the Emerald design in dark and light. */
const OFFER = THEMES.filter((t) => t.value === "emerald" || t.value === "emerald-light");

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
        <strong>New: the Emerald design, dark and light.</strong> Try one; the sun or moon button at the top switches between them. Your other themes are in Settings → Preferences.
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
