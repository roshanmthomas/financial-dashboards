"use client";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Base URL of the MyFinance backend. Empty = same origin (production, where the
 * backend serves this app). Set NEXT_PUBLIC_API_URL only for `npm run dev`.
 */
export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");

function goToLogin() {
  if (typeof window === "undefined" || window.location.pathname.startsWith("/login")) return;
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.href = `/login/?next=${next}`;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function detailMessage(body: unknown, fallback: string): string {
  if (body && typeof body === "object" && "detail" in body) {
    const d = (body as { detail: unknown }).detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d) && d.length) {
      const first = d[0] as { loc?: unknown[]; msg?: string };
      const field = Array.isArray(first.loc) ? first.loc[first.loc.length - 1] : "";
      return `${field ? `${field}: ` : ""}${first.msg ?? fallback}`;
    }
  }
  return fallback;
}

/** The laptop did not answer: Kosh is starting, or the laptop just woke up. */
const AWAY = new Set([0, 502, 503, 504]);
const AWAY_TEXT = "Kosh is not answering. Check that your laptop is on and Kosh is running. This page keeps trying by itself.";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * v29.29: reading a figure is tried again for a few seconds when the laptop does
 * not answer. Saving is never repeated by itself, so nothing is booked twice.
 */
export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const reading = !init.method || init.method === "GET";
  for (const pause of reading ? [600, 1500, 3000] : []) {
    try {
      return await call<T>(path, init);
    } catch (e) {
      if (!(e instanceof ApiError) || !AWAY.has(e.status)) throw e;
      await wait(pause);
    }
  }
  return call<T>(path, init);
}

async function call<T>(path: string, init: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...rest,
      headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...(rest.headers || {}) },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
      cache: "no-store",
      credentials: "include",
    });
  } catch {
    throw new ApiError(0, AWAY_TEXT);
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (res.status === 401 && !path.startsWith("/api/auth/")) goToLogin();
  if (!res.ok && AWAY.has(res.status)) throw new ApiError(res.status, detailMessage(body, AWAY_TEXT));
  if (!res.ok) throw new ApiError(res.status, detailMessage(body, `Request failed (${res.status})`));
  return body as T;
}

// --------------------------------------------------------------------------
// Tiny request cache with de-duplication and global invalidation.
// --------------------------------------------------------------------------
const cache = new Map<string, unknown>();
const inflight = new Map<string, Promise<unknown>>();
const listeners = new Set<() => void>();

function load<T>(path: string): Promise<T> {
  const existing = inflight.get(path);
  if (existing) return existing as Promise<T>;
  const p = api<T>(path)
    .then((d) => {
      cache.set(path, d);
      return d;
    })
    .finally(() => inflight.delete(path));
  inflight.set(path, p);
  return p;
}

function refetchAll() {
  cache.clear();
  listeners.forEach((l) => l());
}

// Other tabs of Kosh (and this tab when it comes back into view, e.g. after a
// change made on the phone) refetch so no page keeps showing an old figure.
const channel: BroadcastChannel | null =
  typeof window !== "undefined" && "BroadcastChannel" in window ? new BroadcastChannel("kosh-data") : null;
if (channel) channel.onmessage = () => refetchAll();
if (typeof window !== "undefined") {
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 2000) refetchAll();
  });
}

/** Drop cached responses and make mounted hooks (in every open tab) refetch. */
export function invalidate() {
  refetchAll();
  try {
    channel?.postMessage("changed");
  } catch {
    /* channel closed */
  }
}

export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | undefined>(() => (path ? (cache.get(path) as T | undefined) : undefined));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(!!path && !cache.has(path));
  const current = useRef(path);
  current.current = path;
  const again = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const run = useCallback(() => {
    if (!path) return;
    clearTimeout(again.current);
    if (!cache.has(path)) setLoading(true);
    load<T>(path)
      .then((d) => {
        if (current.current === path) {
          setData(d);
          setError(null);
        }
      })
      .catch((e: Error) => {
        if (current.current !== path) return;
        setError(e.message);
        // Keep what is on screen and ask again until the laptop is back.
        if (e instanceof ApiError && AWAY.has(e.status)) again.current = setTimeout(run, 8000);
      })
      .finally(() => current.current === path && setLoading(false));
  }, [path]);

  useEffect(() => {
    if (path && cache.has(path)) setData(cache.get(path) as T);
    run();
    listeners.add(run);
    return () => {
      listeners.delete(run);
      clearTimeout(again.current);
    };
  }, [path, run]);

  return { data, error, loading: loading && data === undefined, reload: run };
}

/** Run a mutation then refresh every mounted query. */
export async function mutate<T = unknown>(path: string, method: "POST" | "PATCH" | "PUT" | "DELETE", json?: unknown) {
  const res = await api<T>(path, { method, json });
  invalidate();
  return res;
}
