"use client";
/**
 * v29.7 data storytelling: one plain-language sentence at the top of a page,
 * built by that page from its own recorded numbers (never estimates), with up
 * to four supporting facts as chips. Shows a skeleton while data loads and a
 * gentle prompt when there is nothing to tell yet.
 */
import type { LucideIcon } from "lucide-react";
import { Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import type { Tone } from "@/components/visuals";

export type InsightFact = { label: ReactNode; value: ReactNode; tone?: "pos" | "neg" | "warn" };

export function Insight({
  headline,
  facts,
  tone = "teal",
  icon: Icon = Sparkles,
  loading,
  eyebrow = "The story so far",
}: {
  /** One sentence. Pass null when there is nothing to say yet (the card hides). */
  headline: ReactNode | null;
  facts?: (InsightFact | null | false | undefined)[];
  tone?: Tone;
  icon?: LucideIcon;
  loading?: boolean;
  eyebrow?: string;
}) {
  if (loading)
    return (
      <div className="insight t-ink" aria-busy="true">
        <span className="ins-icon"><Icon size={18} aria-hidden /></span>
        <div className="ins-body">
          <div className="skeleton" style={{ height: 12, width: 110, marginBottom: 10 }} />
          <div className="skeleton" style={{ height: 20, width: "70%" }} />
        </div>
      </div>
    );
  if (!headline) return null;
  const shown = (facts ?? []).filter(Boolean) as InsightFact[];
  return (
    <section className={`insight t-${tone}`} aria-label="Summary">
      <span className="ins-icon"><Icon size={18} aria-hidden /></span>
      <div className="ins-body">
        <div className="ins-eyebrow">{eyebrow}</div>
        <p className="ins-headline">{headline}</p>
        {shown.length > 0 && (
          <ul className="ins-facts">
            {shown.map((f, i) => (
              <li key={i}>
                <span>{f.label}</span>
                <strong className={`num ${f.tone ?? ""}`}>{f.value}</strong>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** "a", "a and b", "a, b and c" */
export function joinList(items: string[]) {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Pluralise a count: plural(3, "loan") → "3 loans". */
export function plural(n: number, word: string, many = `${word}s`) {
  return `${n} ${n === 1 ? word : many}`;
}
