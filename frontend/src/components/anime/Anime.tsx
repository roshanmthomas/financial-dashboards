"use client";
/**
 * v29.22 anime layer. Optional and purely decorative: it never shows or
 * changes a financial figure, and it draws nothing when the user picks
 * "No anime" or a non-anime theme (unless "art in every theme" is on).
 *
 * Artwork is ORIGINAL (scripts/gen_anime_art.py), stored locally in
 * public/anime/<universe>/ and lazy-loaded. No franchise characters, logos
 * or names are used; licensed art can replace the files one-for-one.
 */
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Award } from "lucide-react";
import { artOn, universeFor, UNIVERSES, usePrefs, type Prefs } from "@/lib/prefs";

export function sceneUrl(u: string) {
  return `/anime/${u}/scene.svg`;
}
export function figureUrl(u: string) {
  return `/anime/${u}/figure.svg`;
}

export function useAnime(): { on: boolean; universe: string; prefs: Prefs; label: string } {
  const [prefs] = usePrefs();
  const path = usePathname() || "/";
  const universe = universeFor(prefs, path);
  const on = artOn(prefs) && universe !== "none";
  const label = UNIVERSES.find((u) => u.value === universe)?.label ?? "";
  return { on, universe, prefs, label };
}

/** Fixed scene behind the whole page, faint, with optional parallax. */
export function AnimeBackground() {
  const { on, universe, prefs } = useAnime();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!on || !prefs.parallax || prefs.reduce_motion) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (ref.current) ref.current.style.transform = `translate3d(0, ${Math.round(window.scrollY * -0.08)}px, 0)`;
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
    };
  }, [on, prefs.parallax, prefs.reduce_motion]);
  if (!on) return null;
  return (
    <div className="anime-bg" aria-hidden>
      <div ref={ref} className="anime-bg-art" key={universe} style={{ backgroundImage: `url(${sceneUrl(universe)})` }} />
      <div className="anime-bg-veil" />
      {prefs.animate && !prefs.reduce_motion && <AnimeAmbientOverlay universe={universe} />}
    </div>
  );
}

/** Slow drifting particles: petals, embers, sparks or bubbles by universe. */
export function AnimeAmbientOverlay({ universe }: { universe: string }) {
  const [seeds] = useState(() => Array.from({ length: 14 }, (_, i) => ({ l: (i * 71) % 100, d: 9 + ((i * 37) % 9), delay: -((i * 53) % 17), s: 4 + ((i * 13) % 6) })));
  return (
    <div className={`anime-ambient amb-${universe}`}>
      {seeds.map((p, i) => (
        <i key={i} style={{ left: `${p.l}%`, animationDuration: `${p.d}s`, animationDelay: `${p.delay}s`, width: p.s, height: p.s }} />
      ))}
    </div>
  );
}

/** Artwork strip used by the page header (PageHeader renders it when art is on). */
export function AnimeHero({ compact }: { compact?: boolean }) {
  const { on, universe, prefs, label } = useAnime();
  if (!on) return null;
  return (
    <div className={`anime-hero ${compact ? "compact" : ""}`} aria-hidden>
      <img className="anime-hero-scene" src={sceneUrl(universe)} alt="" loading="lazy" decoding="async" />
      {prefs.characters && <img className="anime-hero-figure" src={figureUrl(universe)} alt="" loading="lazy" decoding="async" />}
      <span className="anime-hero-tag">{label}</span>
    </div>
  );
}

/** Section heading with a small universe badge (decorative only). */
export function AnimeSectionHeader({ title, sub, action }: { title: string; sub?: ReactNode; action?: ReactNode }) {
  const { on, universe } = useAnime();
  return (
    <div className="section-title anime-section">
      <div>
        <h3>
          {on && <span className="anime-seal" style={{ backgroundImage: `url(${sceneUrl(universe)})` }} aria-hidden />}
          {title}
        </h3>
        {sub && <p className="muted small" style={{ margin: "2px 0 0" }}>{sub}</p>}
      </div>
      {action}
    </div>
  );
}

/** A character companion panel (Ask Kosh, empty states). */
export function AnimeCharacterPanel({ children }: { children: ReactNode }) {
  const { on, universe, prefs } = useAnime();
  if (!on || !prefs.characters) return <>{children}</>;
  return (
    <div className="anime-companion">
      <img src={figureUrl(universe)} alt="" aria-hidden loading="lazy" />
      <div>{children}</div>
    </div>
  );
}

/** Goal card wrapper: adds the universe scene behind a goal when art is on. */
export function AnimeGoalCard({ children, className = "" }: { children: ReactNode; className?: string }) {
  const { on, universe } = useAnime();
  return (
    <div className={`card anime-goal ${className}`} data-art={on ? "on" : "off"}>
      {on && <div className="anime-goal-art" style={{ backgroundImage: `url(${sceneUrl(universe)})` }} aria-hidden />}
      <div className="anime-goal-body">{children}</div>
    </div>
  );
}

/** Achievement badge. Only rendered for milestones proven by recorded data. */
export function AnimeAchievement({ title, detail, date }: { title: string; detail: ReactNode; date?: string }) {
  return (
    <div className="achievement">
      <span className="achievement-medal" aria-hidden>
        <Award size={18} />
      </span>
      <div style={{ minWidth: 0 }}>
        <div className="achievement-title">{title}</div>
        <div className="muted small">{detail}</div>
        {date && <div className="muted small">{date}</div>}
      </div>
    </div>
  );
}
