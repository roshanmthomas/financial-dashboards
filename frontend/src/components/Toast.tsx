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
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!msg) return;
    setLeaving(false);
    const life = msg.tone === "error" ? 6000 : 3000;
    const t1 = setTimeout(() => setLeaving(true), life - 200);
    const t2 = setTimeout(() => setMsg(null), life);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [msg]);
  if (!msg) return null;
  return (
    <div key={msg.id} className={`toast ${msg.tone === "error" ? "error" : ""} ${leaving ? "leaving" : ""}`} role="status" aria-live="polite">
      {msg.text}
    </div>
  );
}
