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
    // v29.22: Kosh's own "Reduce motion" preference counts too.
    const on = () => setReduce(mq.matches || document.documentElement.dataset.motion === "reduced");
    on();
    mq.addEventListener("change", on);
    window.addEventListener("kosh:prefs", on);
    return () => {
      mq.removeEventListener("change", on);
      window.removeEventListener("kosh:prefs", on);
    };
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

/* -------------------------------------------------- sliding active indicator */
type Box = { x: number; y: number; w: number; h: number };

/**
 * v29.8: a highlight that glides to the active item of a tab bar, switch or nav.
 * Put `ref` on the (position: relative) container, mark the active child with
 * `.on`, `.active` or `[aria-selected="true"]`, and render <SlideIndicator box={box} />
 * inside it. Re-measures when `active` changes and when the container resizes.
 */
export function useActiveIndicator<T extends HTMLElement>(active: unknown) {
  const ref = useRef<T>(null);
  const [box, setBox] = useState<Box | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const on = el.querySelector<HTMLElement>(":scope > .on, :scope > .active, :scope > [aria-selected='true'], :scope .nav-link.active, :scope > .bn-item.on");
      if (!on) return setBox(null);
      const a = on.getBoundingClientRect();
      const c = el.getBoundingClientRect();
      setBox({ x: a.left - c.left + el.scrollLeft - el.clientLeft, y: a.top - c.top + el.scrollTop - el.clientTop, w: a.width, h: a.height });
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    el.querySelectorAll<HTMLElement>(":scope > *").forEach((c) => ro?.observe(c));
    // Fonts can shift widths after first paint.
    document.fonts?.ready.then(measure).catch(() => undefined);
    return () => ro?.disconnect();
  }, [active]);
  return [ref, box] as const;
}

/** The moving highlight. The first placement jumps; later moves glide (CSS, off for reduced motion). */
export function SlideIndicator({ box, className = "" }: { box: Box | null; className?: string }) {
  const placed = useRef(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (box && !placed.current) {
      placed.current = true;
      const t = requestAnimationFrame(() => setReady(true));
      return () => cancelAnimationFrame(t);
    }
  }, [box]);
  return (
    <span
      aria-hidden
      className={`slide-ind ${ready ? "ready" : ""} ${box ? "" : "hidden"} ${className}`}
      style={box ? { transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h } : undefined}
    />
  );
}

/** Content that cross-fades in whenever `id` changes (tab panels, month switchers). */
export function SwapIn({ id, children, className = "" }: { id: string | number; children: ReactNode; className?: string }) {
  return (
    <div key={id} className={`swap-in ${className}`}>
      {children}
    </div>
  );
}
