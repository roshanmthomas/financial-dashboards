"use client";
/**
 * v29.24 cinematic view. A full-screen "film" of a dashboard: one figure per
 * scene, letterboxed, over the page's (original) artwork with a slow camera
 * move, subtitles that explain the number, and charts that draw themselves.
 *
 * Every number comes from the same API data the page shows; nothing here is
 * estimated or invented. Scenes are built per page in lib/films.tsx.
 * Reduced motion: no camera move, no count-up, scenes still advance on tap.
 */
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw, X } from "lucide-react";
import { useReducedMotion } from "@/lib/motion";
import { universeFor, usePrefs } from "@/lib/prefs";
import { sceneUrl } from "@/components/anime/Anime";

export type Scene = {
  key: string;
  /** Small line above the figure, e.g. "Net worth". */
  kicker: string;
  /** The hero: usually one big figure. */
  title: ReactNode;
  /** One line under the hero, e.g. the change since last month. */
  sub?: ReactNode;
  /** Optional picture for the scene: a drawn chart, bars or a list. */
  visual?: ReactNode;
  /** The subtitle: one plain sentence that tells the story of the number. */
  caption: string;
  /** Tone of the light behind the scene. */
  tone?: "gold" | "teal" | "rose" | "violet";
  /** Seconds on screen (default 6.5). */
  hold?: number;
};

export function CinemaPlayer({ title, scenes, loading, onClose }: { title: string; scenes: Scene[]; loading?: boolean; onClose: () => void }) {
  const path = usePathname() || "/";
  const [prefs] = usePrefs();
  const reduce = useReducedMotion();
  const universe = universeFor(prefs, path);
  const [i, setI] = useState(-1); // -1 = opening title card
  const [paused, setPaused] = useState(false);
  const [closing, setClosing] = useState(false);
  const total = scenes.length;
  const ended = i >= total;
  const scene = i >= 0 && i < total ? scenes[i] : null;
  const hold = (scene?.hold ?? (i < 0 ? 3.2 : 6.5)) * 1000;
  const startRef = useRef(0);
  const [progress, setProgress] = useState(0);

  const close = useCallback(() => {
    setClosing(true);
    window.setTimeout(onClose, reduce ? 0 : 420);
  }, [onClose, reduce]);
  const go = useCallback((d: number) => setI((v) => Math.max(-1, Math.min(total, v + d))), [total]);

  // Lock page scroll while the film plays.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // Keyboard: arrows move, space pauses, Esc closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === " ") {
        e.preventDefault();
        setPaused((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, go]);

  // Auto-advance with a progress bar; waits for data on the title card.
  useEffect(() => {
    if (ended || paused || (loading && i === -1)) return;
    startRef.current = performance.now() - progress * hold;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - startRef.current) / hold);
      setProgress(p);
      if (p >= 1) {
        setProgress(0);
        setI((v) => v + 1);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, paused, ended, loading, hold]);
  useEffect(() => setProgress(0), [i]);

  // Tap left third = back, elsewhere = next (phones).
  const onStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button,a")) return;
    const x = e.clientX / window.innerWidth;
    go(x < 0.3 ? -1 : 1);
  };

  const tone = scene?.tone ?? "gold";
  return (
    <div className={`cinema ${closing ? "is-closing" : ""} ${reduce ? "is-still" : ""}`} role="dialog" aria-modal="true" aria-label={`${title}, cinematic view`}>
      <div className="cinema-bg" aria-hidden>
        {universe !== "none" && <div className="cinema-art" key={`art-${i}`} style={{ backgroundImage: `url(${sceneUrl(universe)})` }} />}
        <div className={`cinema-light tone-${tone}`} key={`light-${i}`} />
        <div className="cinema-vignette" />
        <div className="cinema-grain" />
      </div>
      <div className="cinema-bar top" aria-hidden />
      <div className="cinema-bar bottom" aria-hidden />

      <div className="cinema-progress" aria-hidden>
        {scenes.map((s, n) => (
          <span key={s.key}>
            <i style={{ transform: `scaleX(${n < i ? 1 : n === i ? progress : 0})` }} />
          </span>
        ))}
      </div>
      <div className="cinema-top">
        <span className="cinema-mark">Kosh presents · {title}</span>
        <button type="button" className="cinema-icon" onClick={close} aria-label="Close cinematic view">
          <X size={20} />
        </button>
      </div>

      <div className="cinema-stage" onClick={onStageClick}>
        {i < 0 && (
          <div className="cinema-scene cinema-opening" key="open">
            <div className="cinema-kicker">Kosh presents</div>
            <h1 className="cinema-title">{title}</h1>
            <div className="cinema-sub">{loading ? "Gathering your numbers…" : `${total} scenes · about ${Math.round(scenes.reduce((a, s) => a + (s.hold ?? 6.5), 0) / 6) * 6 || 30} seconds`}</div>
          </div>
        )}
        {scene && (
          <div className="cinema-scene" key={scene.key}>
            <div className="cinema-kicker">
              <span className="cinema-count">
                {String(i + 1).padStart(2, "0")} / {String(total).padStart(2, "0")}
              </span>
              {scene.kicker}
            </div>
            <div className="cinema-hero">{scene.title}</div>
            {scene.sub && <div className="cinema-sub">{scene.sub}</div>}
            {scene.visual && <div className="cinema-visual">{scene.visual}</div>}
          </div>
        )}
        {ended && (
          <div className="cinema-scene cinema-opening" key="end">
            <div className="cinema-kicker">The end, for now</div>
            <h1 className="cinema-title">That's your story so far.</h1>
            <div className="cinema-end-actions">
              <button type="button" className="cinema-pill" onClick={() => setI(-1)}>
                <RotateCcw size={16} /> Watch again
              </button>
              <button type="button" className="cinema-pill solid" onClick={close}>
                Back to the dashboard
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="cinema-caption" aria-live="polite">
        {scene && <p key={scene.key}>{scene.caption}</p>}
      </div>

      <div className="cinema-controls">
        <button type="button" className="cinema-icon" onClick={() => go(-1)} aria-label="Previous scene" disabled={i < 0}>
          <ChevronLeft size={20} />
        </button>
        <button type="button" className="cinema-icon" onClick={() => setPaused((p) => !p)} aria-label={paused ? "Play" : "Pause"} disabled={ended}>
          {paused ? <Play size={18} /> : <Pause size={18} />}
        </button>
        <button type="button" className="cinema-icon" onClick={() => go(1)} aria-label="Next scene" disabled={ended}>
          <ChevronRight size={20} />
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ scene visuals */

/** A line that draws itself, with a glowing dot on the latest value. */
export function DrawnLine({ values, labels }: { values: number[]; labels?: [string, string] }) {
  if (values.length < 2) return null;
  const W = 640, H = 150, P = 8;
  const lo = Math.min(...values), hi = Math.max(...values);
  const span = hi - lo || 1;
  const pts = values.map((v, n) => [P + ((W - 2 * P) * n) / (values.length - 1), H - P - ((H - 2 * P) * (v - lo)) / span]);
  const d = pts.map((p, n) => `${n ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <div className="cinema-line">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Trend over recent months">
        <path className="cinema-line-stroke" d={d} pathLength={1} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="cinema-line-dot" style={{ left: `${(last[0] / W) * 100}%`, top: `${(last[1] / H) * 100}%` }} />
      {labels && (
        <div className="cinema-line-labels">
          <span>{labels[0]}</span>
          <span>{labels[1]}</span>
        </div>
      )}
    </div>
  );
}

/** Horizontal bars that grow one after another. */
export function GrowBars({ rows }: { rows: { label: string; value: number; text: string; accent?: boolean }[] }) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div className="cinema-bars">
      {rows.map((r, n) => (
        <div className={`cinema-bar-row ${r.accent ? "accent" : ""}`} key={r.label} style={{ animationDelay: `${0.5 + n * 0.14}s` }}>
          <span className="lbl">{r.label}</span>
          <span className="track">
            <i style={{ width: `${(r.value / max) * 100}%`, animationDelay: `${0.6 + n * 0.14}s` }} />
          </span>
          <span className="val">{r.text}</span>
        </div>
      ))}
    </div>
  );
}

/** Two figures facing each other, e.g. money in and money out. */
export function Versus({ left, right }: { left: { label: string; text: string; value: number }; right: { label: string; text: string; value: number } }) {
  const max = Math.max(left.value, right.value, 1);
  return (
    <div className="cinema-versus">
      {[left, right].map((s, n) => (
        <div key={s.label} className={`side ${n ? "out" : "in"}`}>
          <span className="lbl">{s.label}</span>
          <span className="num">{s.text}</span>
          <span className="pillar">
            <i style={{ height: `${Math.max(6, (s.value / max) * 100)}%`, animationDelay: `${0.6 + n * 0.25}s` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

/** A short list of upcoming dates, revealed one by one. */
export function DueList({ rows }: { rows: { date: string; label: string; amount: string; late?: boolean }[] }) {
  return (
    <div className="cinema-dues">
      {rows.map((r, n) => (
        <div key={`${r.date}-${r.label}-${n}`} className={`cinema-due ${r.late ? "late" : ""}`} style={{ animationDelay: `${0.5 + n * 0.16}s` }}>
          <span className="d">{r.date}</span>
          <span className="l">{r.label}</span>
          <span className="a">{r.amount}</span>
        </div>
      ))}
    </div>
  );
}
