# Kosh design system (v29.22)

Kosh looks like a private bank's client portal: calm surfaces, serif headings, champagne accents and dense but readable figures. An optional anime layer adds original artwork behind the interface. It never changes a number.

## Tokens

All colour, surface and chart tokens live in `frontend/src/app/themes.css` as CSS variables on `html[data-theme]`. Components never hard-code a colour; they use a token.

Glass (v29.30, the default) is the emerald pair plus `html[data-look="glass"]`, in `glass.css`. Keep `backdrop-filter` off cards: dialogs open inside them and would be trapped.

| Token | Use |
| --- | --- |
| `--bg`, `--surface`, `--surface-2`, `--border` | page, card, raised card, hairlines |
| `--deep`, `--deep-2`, `--deep-3` | dark brand surfaces: sidebar, hero, primary buttons |
| `--navy` | heading ink (light in the dark themes) |
| `--ink`, `--text`, `--text-muted` | body text levels |
| `--champagne`, `--champagne-soft`, `--gold` | accents, eyebrows, focus rings |
| `--positive`, `--negative`, `--warning` | gains, losses, overdue |
| `--c1` … `--c9` | chart series, in order; `--c9` is "Other" |
| `--grid`, `--cursor`, `--base-track` | chart grid lines, hover cursor, empty meter tracks |
| `--side-*` | sidebar text, hover and active colours |

Spacing uses `--space-1` … `--space-8` (4 px steps up to 48 px). Density "compact" (Preferences) tightens card padding only.

## Type

Headings: Source Serif (variable). Body and figures: Inter with tabular numbers. Amounts are always ₹ in the Indian grouping (₹1,23,456), two decimals only where paise matter.

## Components

`frontend/src/components/ui.tsx` and friends:

- **PageHeader**: the page hero on all 25 pages. Eyebrow (group · page), serif title, description, month chip on month-based pages, contour lines and optional anime figure.
- **StatTile / KPICard / MiniKPI**: every figure can take a `breakdown` (hover or tap shows how it is made, see `Explain.tsx`).
- **Insight**: the one-sentence story at the top of a page, built only from that page's data.
- **Tabs, Segmented, ViewToggle**: one gliding active indicator (`useActiveIndicator`).
- **DataTable**: sortable; every row needs an `id`.
- **Charts** (`components/charts`): every chart has a legend, a tooltip, `role="img"` with an `aria-label`, and a **View as table** disclosure with the same numbers.
- **Showcase** (`components/showcase/Showcase.tsx`): Financial Story, Achievements, Wealth Timeline, What-if Simulator, Portfolio Explorer.
- **Anime** (`components/anime/Anime.tsx`): background, ambient overlay, hero figure, section header, character panel, goal card, achievement badge.
- **DemoRibbon**: the "Illustrative Demo Data" band in showcase mode.

## Rules

1. One figure, one backend calculation. The frontend formats; it never recomputes a total.
2. Estimates and projections carry a visible label ("Projection", "Estimated").
3. Months without records are shown as gaps or "no record", never filled in.
4. A theme or the anime layer may change how a page looks, never what it says.
