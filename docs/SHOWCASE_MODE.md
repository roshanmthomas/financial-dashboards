# Showcase mode

Showcase mode lets you show Kosh to someone without your real money on screen.

```
python scripts/start_demo.py            # http://localhost:8100
python scripts/start_demo.py --fresh    # rebuild the demo data with today's dates
```

What it does:

- Builds `demo-seed.db` once in `~/.kosh-demo` with `scripts/demo_data.py` (fictional accounts, holdings, loans, cards, people) and serves a copy, `demo.db`.
- Sets `KOSH_DEMO=1`. Every page shows an **Illustrative Demo Data** ribbon with **Reset**, which restores `demo.db` from the seed.
- Never opens `finance.db`: the server refuses to start in showcase mode on a file with that name, and the script refuses a folder that contains one.
- Does not start Gmail import or automatic backups and asks for no password. It listens on 127.0.0.1 only.
- Runs beside your real Kosh (port 8000) without touching it.

`POST /api/demo/reset` exists only in showcase mode; on your real Kosh it answers 404.

All screenshots in the redesign were taken from this demo data.
