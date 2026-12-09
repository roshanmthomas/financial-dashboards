# Visual regression

Screenshots are taken with Playwright against a server running on demo data (SHOWCASE_MODE.md), never real data.

Matrix: 25 pages plus sign-in × widths 1920, 1440, 768, 390 × themes Private Wealth, Midnight Luxury, Anime Universe, Minimal.

For each shot the script records:

- horizontal overflow (`scrollWidth > innerWidth`): must be 0;
- page errors in the console: must be none.

Calculation parity is checked separately: save every `GET /api/analytics|money|obligations|tax` response from the demo database before and after a change and compare. They must be identical unless the change is meant to alter a calculation.

Backend tests: `cd backend && python -m pytest -q`. v29.22 adds `test_v2922_preferences.py`, `test_v2922_showcase.py` and `test_v2922_demo.py`.
