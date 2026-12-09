"use client";
import { FlaskConical, RotateCcw } from "lucide-react";
import { useState } from "react";
import { api, useApi } from "@/lib/api";

/** Shown on every page when Kosh runs in showcase mode (KOSH_DEMO=1). */
export function DemoRibbon() {
  const { data } = useApi<{ demo?: boolean }>("/api/health");
  const [busy, setBusy] = useState(false);
  if (!data?.demo) return null;
  const reset = async () => {
    if (!window.confirm("Reset the demo data to its starting state? Only the illustrative demo database is changed.")) return;
    setBusy(true);
    try {
      await api("/api/demo/reset", { method: "POST" });
      sessionStorage.clear();
      window.location.reload();
    } catch {
      setBusy(false);
      window.alert("The demo could not be reset.");
    }
  };
  return (
    <div className="demo-ribbon" role="status">
      <FlaskConical size={14} aria-hidden />
      <span>Illustrative Demo Data<span className="demo-long"> · not real financial information</span></span>
      <button type="button" className="demo-reset" onClick={reset} disabled={busy}>
        <RotateCcw size={12} aria-hidden /> {busy ? "Resetting…" : "Reset"}
      </button>
    </div>
  );
}
