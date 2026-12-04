# Deploy Kosh (MyFinance v29) for phone and web

Kosh is one app: the FastAPI server also serves the web pages, so your phone and
your computer use the same address. There are two ways to run it, and both use
the same build.

| | Cloud (Render) | Your own PC |
|---|---|---|
| Works away from home | Yes | Only with Tailscale (below) |
| PC must stay on | No | Yes |
| Cost | Render Starter plan (paid; disks are not available on the free plan) | Free |
| Where data lives | A private disk attached to your Render service | `backend\finance.db` on your PC |

Your data is never reset by a deploy, restart or upgrade. The app only creates
tables that are missing; it does not migrate, wipe or overwrite records.

## 1. Cloud: Render (recommended for phone use)

1. Create a free account at render.com and connect GitHub.
2. In Render choose **New → Blueprint**, pick the `financial-dashboards`
   repository and the branch you want (after PR #1 merges, `main`).
3. Render reads `render.yaml` and asks for **MYFINANCE_PASSWORD**. Use a long
   password (12+ characters). `MYFINANCE_SECRET` is generated for you.
4. Click **Apply**. The first build takes about 5 minutes. Render gives you an
   address like `https://kosh-xxxx.onrender.com`.

What `render.yaml` sets up:

- A Docker web service built from `Dockerfile` (web build + Python runtime).
- A 1 GB persistent disk mounted at `/data`. The database is
  `/data/finance.db` and backups go to `/data/backups`. Redeploys keep it.
- An automatic backup every 24 hours, keeping the last 30.
- Health check on `/api/health`.
- The container refuses to start without `MYFINANCE_PASSWORD`, so it can never
  be exposed without a login.

### Bring your existing data to the cloud

On your PC, open **Data → Backup & restore → Export JSON**. On the cloud app,
open **Data → Import**, choose **Merge** and confirm. Merge never deletes
anything. (Replace requires typing `REPLACE` and makes a safety backup first.)

### Take a copy of your cloud data

**Data → Export JSON** at any time, or download a backup from the same page.
Keep one on your PC every month.

## 2. On your own PC (Windows)

**Recommended:** follow [LAPTOP_SETUP.md](LAPTOP_SETUP.md). It sets up auto-start and phone access from anywhere through Tailscale in one script. The manual steps are below.

Requirements: Python 3.11+ and Node.js 20+.

```bat
start.bat
```

The first run installs packages and builds the web app, then opens the app on
<http://127.0.0.1:8000>. Your data is `backend\finance.db`.

### Use it from your phone at home (same Wi-Fi)

```bat
set MYFINANCE_PASSWORD=choose-a-long-password
start.bat phone
```

Find your PC's address with `ipconfig` (IPv4, for example `192.168.1.20`) and
open `http://192.168.1.20:8000` on the phone. Windows may ask to allow Python
through the firewall: allow it on **Private** networks only.

### Use it from anywhere without the cloud: Tailscale

Install Tailscale on the PC and the phone and sign in to both with the same
account. Then open `http://<pc-name>:8000` on the phone from any network. The
traffic stays inside your private Tailscale network.

## 3. Add Kosh to your phone's home screen

- **Android (Chrome):** open the address, tap ⋮ → **Add to Home screen** /
  **Install app**. Long-press the icon for a **Quick add** shortcut.
- **iPhone (Safari):** open the address, tap Share → **Add to Home Screen**.

It opens full screen like an app. The **+** button at the bottom adds an
expense in a few taps; it remembers the last account you used.

## Environment variables

| Variable | Purpose | Default |
|---|---|---|
| `MYFINANCE_PASSWORD` | Turns on the login screen | off (local only) |
| `MYFINANCE_SECRET` | Signs login sessions; set it so logins survive restarts | derived from the password |
| `MYFINANCE_DB` | Database file | `backend/finance.db` |
| `MYFINANCE_BACKUP_DIR` | Backup folder | `backend/backups` |
| `MYFINANCE_AUTO_BACKUP_HOURS` | Hours between automatic backups | `24` |
| `MYFINANCE_AUTO_BACKUP_KEEP` | Automatic backups kept | `30` |
| `MYFINANCE_DISABLE_AUTO_BACKUP` | `1` turns automatic backups off | off |
| `MYFINANCE_REQUIRE_PASSWORD` | `1` refuses to start without a password (set in Docker) | off |
| `MYFINANCE_WEB_DIR` | Folder of the built web app | `frontend/out` |

## Security notes

- One password protects everything. Sessions use an HttpOnly, SameSite cookie
  (Secure over HTTPS) and last 30 days. Eight wrong passwords in 15 minutes
  locks login for that address for a while.
- No analytics or third-party trackers. The service worker never caches
  `/api/` responses, so financial data is not stored offline on the phone.
- Logs never print amounts or descriptions.
