# Design architecture (v29.22)

## Files

| File | What it holds |
| --- | --- |
| `frontend/src/app/themes.css` | token sets for the four themes |
| `frontend/src/app/globals.css` | base layout and components (since v29), now token-only |
| `frontend/src/app/design.css` | v29.22 layer: shell, page hero, anime layer, login, settings, showcase, demo ribbon, mobile rules |
| `frontend/src/lib/prefs.tsx` | display preferences: type, defaults, universes, page→universe map, `usePrefs` |
| `frontend/src/lib/prefs-boot.ts` | inline script in `<head>` that applies the saved theme before first paint |
| `frontend/src/components/AppShell.tsx` | sidebar groups, header, search, theme and profile menus, month picker, bell, demo ribbon |
| `frontend/src/components/anime/Anime.tsx` | anime components |
| `frontend/src/components/showcase/Showcase.tsx` | showcase features |
| `backend/app/showcase.py` | read-only story, achievements and what-if calculations |
| `backend/app/demo.py` | showcase (demo) mode guard and reset |

## Preferences flow

1. The `<head>` boot script reads `localStorage["kosh.prefs"]` and sets `data-theme`, `data-art`, `data-motion` and `data-density` on `<html>` before React loads, so there is no flash.
2. `usePrefsSync` loads `GET /api/settings/preferences` once signed in, so the same look follows you to the phone.
3. `usePrefs().set()` writes localStorage, fires a `kosh:prefs` event (other components re-read) and saves with `PUT /api/settings/preferences`. The backend validates every field (`PREF_CHOICES`, `PREF_BOOLS`, `PREF_PERCENT` in `main.py`).

Preferences are stored in the existing `settings` table under the key `preferences`. No schema change.

## Global month

`useGlobalMonth` keeps the selected month in `sessionStorage["kosh.month"]`. Pages in `MONTH_PAGES` (`lib/nav.ts`) show it in the header (and under the header on phones); the page hero shows the same month as a chip.

## Showcase endpoints

`GET /api/showcase/story?month=`, `/api/showcase/achievements`, `/api/showcase/what-if`. Each reuses existing calculations (`analytics.month_summary`, `money.monthly_expense`, `analytics.networth_history`, `analytics.position`) and writes nothing.

## Calculation parity

Before each phase merged, every `GET` under `/api/analytics`, `/api/money`, `/api/obligations` and `/api/tax` (30 endpoints) was saved from the demo database and compared with v29.21. All phases: 0 differences.
