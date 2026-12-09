# Theme guide

Change the look in **Settings → Preferences**, or from the palette button in the header. The choice is saved to Kosh, so the phone and the laptop match.

| Theme | Feel | Default art |
| --- | --- | --- |
| **Private Wealth** (default) | ivory and deep green, champagne accents | off |
| **Midnight Luxury** | near-black, emerald and gold | off |
| **Anime Universe** | indigo night, cyan and warm gold | on |
| **Minimal** | grey and white, no decoration | off |

## Preferences

- **Universe**: Auto (each page has its own scene, see PAGE_INVENTORY.md), one universe everywhere, or None.
- **Art intensity** (desktop and phone separately), **show characters**, **animate scenes**, **parallax**, **reduce motion**, **art on every page**.
- **Density**: comfortable or compact.
- **Notifications**: which reminders the bell shows (overdue items always show).

## Adding a theme

1. Copy a block in `themes.css`, give it `[data-theme="yourname"]`, and set every token listed in DESIGN_SYSTEM.md.
2. Add it to `THEMES` in `lib/prefs.tsx` and to `PREF_CHOICES["theme"]` in `backend/app/main.py`.
3. Run the screenshot script (VISUAL_REGRESSION.md) for all pages in the new theme and check contrast (ACCESSIBILITY.md).
