# Anime assets

## Why the artwork is original

The redesign brief named specific series (Naruto, One Piece, Jujutsu Kaisen, Demon Slayer, Dragon Ball, Solo Leveling). Kosh has no licence for their characters, artwork, logos or names, so it does not use them. Instead each "universe" is an original scene and figure in an anime-inspired style with a generic name:

| Universe | Inspired mood | Used on |
| --- | --- | --- |
| Shinobi Dawn | village at sunrise, ninja silhouette | Overview, Accounts, Tax, Obligations, Sign in |
| Grand Voyage | ship on open sea | Investments, Allocation, Portfolio Review, People, RDs |
| Cursed Night | dark city, violet energy | Transactions, Money flow, Expenses, Close, Inbox, Leaks, Loans |
| Moonlit Blade | moon, bamboo, swordsman | Insurance, Reports, Data |
| Sky Warrior | clouds, golden aura | Goals, Plan |
| Shadow Gate | portal, blue glow | Forecast, Ask Kosh |
| Neon Grid | neon city | Credit Cards |

## Files

`scripts/gen_anime_art.py` writes `frontend/public/anime/<universe>/scene.svg` and `figure.svg`. They are vector, small (a few KB) and work offline.

## Replacing art

If you own or license artwork, replace the two files of a universe one for one (same names; PNG/WebP also works if you change the extension in `sceneUrl` / `figureUrl` in `components/anime/Anime.tsx`). Keep the figure on a transparent background and facing left, since it sits at the right edge of the page hero. Do not commit artwork you have no right to redistribute.

## Behaviour

Art sits behind a veil so text keeps its contrast. It is decorative (`aria-hidden`), never carries information, and shows in the Anime Universe theme, or in any theme with Preferences → Art on every page. Universe = None turns it off everywhere; reduce motion stops its animation only.
