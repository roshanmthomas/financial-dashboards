"use client";
import { useEffect, useState } from "react";

type Msg = { id: number; text: string; tone: "info" | "error" };
let listeners: ((m: Msg) => void)[] = [];
let seq = 0;

/** Show a short notification. */
export function toast(text: string, tone: "info" | "error" = "info") {
  const m = { id: ++seq, text, tone };
  listeners.forEach((l) => l(m));
}

export function Toaster() {
  const [msg, setMsg] = useState<Msg | null>(null);
  useEffect(() => {
    const l = (m: Msg) => setMsg(m);
    listeners.push(l);
    return () => {
      listeners = listeners.filter((x) => x !== l);
    };
  }, []);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), msg.tone === "error" ? 6000 : 3000);
    return () => clearTimeout(t);
  }, [msg]);
  if (!msg) return null;
  return (
    <div className={`toast ${msg.tone === "error" ? "error" : ""}`} role="status" aria-live="polite">
      {msg.text}
    </div>
  );
}
