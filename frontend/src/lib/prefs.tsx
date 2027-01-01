"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";

/**
 * v29.22 display preferences: theme, anime universe, artwork and motion.
 * Stored in the backend settings table (key "preferences") so every device
 * gets the same look, and cached in localStorage so the theme is applied
 * before first paint. Preferences never feed any financial calculation.
 */
export type Theme = "glass" | "glass-light" | "private" | "midnight" | "emerald" | "emerald-light" | "anime" | "minimal";
export type Universe = "auto" | "shinobi" | "voyage" | "cursed" | "blade" | "sky" | "shadow" | "neon" | "none";

export type Prefs = {
  theme: Theme;
  universe: Universe;
  art_intensity: number; // 0-100
  mobile_art_intensity: number; // 0-100
  characters: boolean;
  animate: boolean; // ambient artwork effects
  parallax: boolean;
  reduce_motion: boolean;
  art_everywhere: boolean; // show anime art in non-anime themes too
  density: "comfortable" | "compact";
  glass_seen: boolean; // the one-time switch to Glass (v29.30) has happened
  notify_obligations: boolean;
  notify_premiums: boolean;
  notify_emis: boolean;
  notify_cards: boolean;
  notify_quality: boolean;
};

export const DEFAULT_PREFS: Prefs = {
  theme: "glass",
  universe: "auto",
  art_intensity: 70,
  mobile_art_intensity: 40,
  characters: true,
  animate: true,
  parallax: true,
  reduce_motion: false,
  art_everywhere: false,
  density: "comfortable",
  glass_seen: false,
  notify_obligations: true,
  notify_premiums: true,
  notify_emis: true,
  notify_cards: true,
  notify_quality: true,
};

export const THEMES: { value: Theme; label: string; note: string; swatch: string[] }[] = [
  { value: "glass", label: "Glass", note: "Frosted panes over deep emerald, blue and violet light", swatch: ["#071a1c", "#1f7f73", "#2b5f9e", "#6ceac4"] },
  { value: "glass-light", label: "Glass Light", note: "The same frosted panes in daylight", swatch: ["#e6f1f0", "#a9e6d3", "#b9d9f5", "#036249"] },
  { value: "private", label: "Private Wealth", note: "Light, elegant, sage ivory and forest", swatch: ["#f2f3ec", "#163029", "#0f7d70", "#b9a16a"] },
  { value: "midnight", label: "Midnight Luxury", note: "Deep navy with champagne and teal", swatch: ["#080f19", "#121c27", "#20b8a5", "#d8c28c"] },
  { value: "emerald", label: "Midnight Emerald", note: "Dark fintech look: near-black green with bright emerald", swatch: ["#04120e", "#0a1d18", "#2fd3a0", "#8ff0cc"] },
  { value: "emerald-light", label: "Emerald Light", note: "The same design in daylight: white, mint and deep emerald", swatch: ["#f0f6f3", "#042a20", "#047857", "#34c796"] },
  { value: "anime", label: "Anime Universe", note: "Cinematic dark with original anime-style scenes", swatch: ["#090c1e", "#3b2f8f", "#46b5ff", "#ff9a4d"] },
  { value: "minimal", label: "Minimal", note: "White, forest green and grey; maximum readability", swatch: ["#fafaf7", "#ffffff", "#163029", "#6f7672"] },
];

/** Looks that come in dark and light; the header's sun/moon button flips between them. */
export const THEME_PAIR: Partial<Record<Theme, Theme>> = { glass: "glass-light", "glass-light": "glass", emerald: "emerald-light", "emerald-light": "emerald" };

/** Glass is drawn on the emerald pair's colours, so it shares that pair's data-theme (see glass.css). */
const isGlass = (t: Theme) => t === "glass" || t === "glass-light";
const baseTheme = (t: Theme) => (t === "glass" ? "emerald" : t === "glass-light" ? "emerald-light" : t);

/** The user asked for the glass look on the whole app: move each setup to it once, keeping dark or light and any artwork. */
function toGlassOnce(p: Prefs): Prefs {
  if (p.glass_seen) return p;
  const light = p.theme === "private" || p.theme === "minimal" || p.theme === "emerald-light" || p.theme === "glass-light";
  return { ...p, theme: light ? "glass-light" : "glass", art_everywhere: p.art_everywhere || p.theme === "anime", glass_seen: true };
}

/** Browser / iPhone status-bar colour for each theme. */
const BAR_COLOR: Record<Theme, string> = {
  glass: "#0b2427",
  "glass-light": "#e6f1f0",
  private: "#163029",
  midnight: "#080f19",
  emerald: "#04120e",
  "emerald-light": "#042a20",
  anime: "#090c1e",
  minimal: "#163029",
};

/** Original anime-inspired universes. Names are generic on purpose (no franchise artwork or names). */
export const UNIVERSES: { value: Exclude<Universe, "auto" | "none">; label: string; mood: string; inspired: string }[] = [
  { value: "shinobi", label: "Shinobi Dawn", mood: "Dawn over mountain villages", inspired: "ninja adventure" },
  { value: "voyage", label: "Grand Voyage", mood: "Open sea and a sailing ship", inspired: "pirate voyage" },
  { value: "cursed", label: "Cursed Night", mood: "Violet city night, crackling energy", inspired: "dark sorcery" },
  { value: "blade", label: "Moonlit Blade", mood: "Full moon, wisteria and still water", inspired: "swordsman tale" },
  { value: "sky", label: "Sky Warrior", mood: "Golden aura over desert mesas", inspired: "martial arts power-up" },
  { value: "shadow", label: "Shadow Gate", mood: "A glowing gate among dark spires", inspired: "dungeon hunter" },
  { value: "neon", label: "Neon Grid", mood: "Synthwave skyline", inspired: "cyberpunk" },
];

/** "Combined universe": each module gets the scene that suits it. */
const PAGE_UNIVERSE: Record<string, Exclude<Universe, "auto" | "none">> = {
  "/": "shinobi",
  "/accounts": "shinobi",
  "/tax": "shinobi",
  "/obligations": "shinobi",
  "/transactions": "cursed",
  "/money-flow": "cursed",
  "/expenses": "cursed",
  "/close": "cursed",
  "/inbox": "cursed",
  "/leaks": "cursed",
  "/loans": "cursed",
  "/investments": "voyage",
  "/allocation": "voyage",
  "/portfolio-review": "voyage",
  "/people": "voyage",
  "/deposits": "voyage",
  "/month": "cursed",
  "/bills": "cursed",
  "/budgets": "sky",
  "/goals": "sky",
  "/plan": "sky",
  "/insurance": "blade",
  "/credit-cards": "neon",
  "/forecast": "shadow",
  "/reports": "blade",
  "/data": "blade",
  "/ask": "shadow",
  "/login": "shinobi",
};

export function universeFor(prefs: Prefs, page: string): Exclude<Universe, "auto"> {
  if (prefs.universe === "none") return "none";
  if (prefs.universe !== "auto") return prefs.universe;
  return PAGE_UNIVERSE[page.replace(/\/$/, "") || "/"] ?? "shinobi";
}

/** True when artwork should be drawn at all. */
export function artOn(prefs: Prefs): boolean {
  return prefs.universe !== "none" && (prefs.theme === "anime" || prefs.art_everywhere);
}

const LS = "kosh.prefs";
const EVT = "kosh:prefs";

export function readPrefs(): Prefs {
  try {
    const raw = window.localStorage.getItem(LS);
    if (raw) return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    /* storage unavailable */
  }
  return DEFAULT_PREFS;
}

export function applyPrefs(p: Prefs, animate = false) {
  const el = document.documentElement;
  if (animate && !p.reduce_motion) {
    el.classList.add("theme-switching");
    window.setTimeout(() => el.classList.remove("theme-switching"), 450);
  }
  el.dataset.theme = baseTheme(p.theme);
  if (isGlass(p.theme)) el.dataset.look = "glass";
  else delete el.dataset.look;
  el.dataset.motion = p.reduce_motion ? "reduced" : "full";
  el.dataset.density = p.density;
  el.dataset.art = artOn(p) ? "on" : "off";
  el.style.setProperty("--art-intensity", String(p.art_intensity / 100));
  el.style.setProperty("--art-intensity-mobile", String(p.mobile_art_intensity / 100));
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", BAR_COLOR[p.theme] ?? "#163029");
}

export function usePrefs(): [Prefs, (patch: Partial<Prefs>) => void] {
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  useEffect(() => {
    setPrefs(readPrefs());
    const on = () => setPrefs(readPrefs());
    window.addEventListener(EVT, on);
    return () => window.removeEventListener(EVT, on);
  }, []);
  const update = useCallback((patch: Partial<Prefs>) => {
    const next = { ...readPrefs(), ...patch };
    try {
      window.localStorage.setItem(LS, JSON.stringify(next));
    } catch {
      /* ignore */
    }
    applyPrefs(next, "theme" in patch);
    window.dispatchEvent(new Event(EVT));
    // Save to the settings table so other devices follow; display only, best effort.
    api("/api/settings/preferences", { method: "PUT", json: next }).catch(() => null);
  }, []);
  return [prefs, update];
}

/** Mount once in the shell: loads the saved preferences from the backend. */
export function usePrefsSync(enabled: boolean) {
  useEffect(() => {
    applyPrefs(readPrefs());
    if (!enabled) return;
    api<Partial<Prefs>>("/api/settings/preferences")
      .then((server) => {
        const saved = server && Object.keys(server).length ? server : {};
        const next = toGlassOnce({ ...DEFAULT_PREFS, ...saved });
        if (!saved.glass_seen && "theme" in saved) api("/api/settings/preferences", { method: "PUT", json: next }).catch(() => null);
        try {
          window.localStorage.setItem(LS, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        applyPrefs(next);
        window.dispatchEvent(new Event(EVT));
      })
      .catch(() => null);
  }, [enabled]);
}
