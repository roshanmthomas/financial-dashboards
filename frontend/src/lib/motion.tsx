"use client";
/**
 * Small motion helpers (no animation library):
 *  - useReducedMotion: follows the OS "reduce motion" setting,
 *  - useCountUp / CountUp: numbers glide from their previous value to the new one,
 *  - useClosing: lets a dialog play its exit animation before it unmounts.
 * Every helper falls back to "no motion" when the user asks for reduced motion.
 */
import { cloneElement, isValidElement, useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactElement, type ReactNode, type RefObject } from "react";

export const MOTION = { countUp: 750, exit: 170 } as const;

export function useReducedMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduce(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduce;
}

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

/** Animated number: first shows count up from 0, later changes glide from the old value. */
export function useCountUp(target: number | null | undefined, duration: number = MOTION.countUp) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState<number | null | undefined>(() => (typeof target === "number" ? 0 : target));
  const from = useRef(0);
  useEffect(() => {
    if (typeof target !== "number" || !Number.isFinite(target)) {
      setShown(target);
      return;
    }
    const start = typeof from.current === "number" ? from.current : 0;
    if (reduce || start === target) {
      from.current = target;
      setShown(target);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const v = start + (target - start) * easeOutCubic(p);
      from.current = v;
      setShown(v);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration, reduce]);
  return shown;
}

/*
 * CountUp over an already-formatted string such as "₹12,34,567", "-₹4,500",
 * "₹3.2L", "18.4%" or "+2.1%". The number inside glides while the prefix,
 * suffix, grouping and decimal places stay exactly as formatted. Text that is
 * not a plain amount (dates, "12 days", "—") is shown as it is.
 */
const AMOUNT = /^([+\-−]?₹?\s?)(\d[\d,]*(?:\.\d+)?)(%|\s?(?:L|Cr|K|x|×))?$/;

function parseAmount(text: string) {
  const m = AMOUNT.exec(text.trim());
  if (!m) return null;
  const digits = m[2];
  const decimals = digits.includes(".") ? digits.split(".")[1].length : 0;
  const grouped = digits.includes(",");
  const value = Number(digits.replace(/,/g, ""));
  if (!Number.isFinite(value)) return null;
  return { prefix: m[1], suffix: m[3] ?? "", value, decimals, grouped };
}

export function CountUpText({ text }: { text: string }) {
  const parsed = parseAmount(text);
  const v = useCountUp(parsed ? parsed.value : null);
  if (!parsed || typeof v !== "number") return <>{text}</>;
  const body = parsed.grouped
    ? v.toLocaleString("en-IN", { minimumFractionDigits: parsed.decimals, maximumFractionDigits: parsed.decimals })
    : v.toFixed(parsed.decimals);
  return <>{`${parsed.prefix}${body}${parsed.suffix}`}</>;
}

/** Animate a string value; anything else (elements, numbers) renders unchanged. */
export function CountUp({ children }: { children: ReactNode }) {
  if (typeof children === "string") return <CountUpText text={children} />;
  // e.g. <span className="pos">{inr(x)}</span>: animate the text inside, keep the wrapper.
  if (isValidElement(children)) {
    const el = children as ReactElement<{ children?: ReactNode }>;
    if (typeof el.props.children === "string") return cloneElement(el, undefined, <CountUpText text={el.props.children} />);
  }
  return <>{children}</>;
}

/**
 * Exit animations for dialogs: call `close()` instead of onClose; the element
 * gets `closing` for a moment (CSS plays the exit) and then onClose runs.
 */
export function useClosing(onClose: () => void, ms: number = MOTION.exit) {
  const reduce = useReducedMotion();
  const [closing, setClosing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const close = useCallback(() => {
    if (timer.current) return;
    if (reduce) return latest.current();
    setClosing(true);
    timer.current = setTimeout(() => latest.current(), ms);
  }, [reduce, ms]);
  return { closing, close };
}

/**
 * Drag a bottom sheet down to dismiss it (phones). Spread the returned handlers
 * on the grip/header. A drag past 90px, or a quick flick, closes the sheet;
 * anything shorter springs back.
 */
export function useSwipeDown(ref: RefObject<HTMLElement | null>, onDismiss: () => void) {
  const start = useRef<{ y: number; t: number; id: number } | null>(null);
  const dy = useRef(0);
  const latest = useRef(onDismiss);
  latest.current = onDismiss;

  const onPointerDown = useCallback((e: RPointerEvent) => {
    if (e.pointerType === "mouse" || (e.target as HTMLElement).closest("button, a, input, select, textarea")) return;
    start.current = { y: e.clientY, t: performance.now(), id: e.pointerId };
    dy.current = 0;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (ref.current) ref.current.style.transition = "none";
  }, [ref]);

  const onPointerMove = useCallback((e: RPointerEvent) => {
    if (!start.current || e.pointerId !== start.current.id || !ref.current) return;
    dy.current = Math.max(0, e.clientY - start.current.y);
    ref.current.style.transform = `translateY(${dy.current}px)`;
  }, [ref]);

  const onPointerUp = useCallback(() => {
    const s = start.current;
    const el = ref.current;
    start.current = null;
    if (!s || !el) return;
    const velocity = dy.current / Math.max(1, performance.now() - s.t);
    const dismiss = dy.current > 90 || (velocity > 0.6 && dy.current > 24);
    el.style.transition = "transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)";
    el.style.transform = dismiss ? "translateY(100%)" : "";
    if (dismiss) setTimeout(() => latest.current(), 180);
  }, [ref]);

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp };
}
