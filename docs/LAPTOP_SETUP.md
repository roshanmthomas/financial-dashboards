# Run Kosh on your laptop and use it from your phone anywhere

Your data stays on your laptop in `backend\finance.db`. Your phone reaches it
over mobile data or any Wi-Fi through **Tailscale**, a free private network
between your own devices. Nothing is opened to the public internet.

Kosh is reachable whenever the laptop is **on, signed in to Windows (it can be
locked) and online**. If the laptop sleeps or shuts down, the phone can't reach
it until it wakes up; your data is safe either way.

## One-time setup (about 20 minutes)

### 1. Install the tools on the laptop
- **Python 3.12**: <https://www.python.org/downloads/>. On the first installer screen tick **Add python.exe to PATH**.
- **Node.js 22 LTS**: <https://nodejs.org/>, with the default options.
- **Git**: <https://git-scm.com/download/win>, with the default options.
- **Tailscale**: <https://tailscale.com/download/windows>. Sign in with Google or any account.

### 2. Get Kosh
Open **Command Prompt** and run:

```bat
cd %USERPROFILE%
git clone https://github.com/roshanmthomas/financial-dashboards.git Kosh
cd Kosh
git checkout claude/project-thread-9gqlqj
```

After the pull request is merged, use `main` instead of the branch name.

Keep the folder outside OneDrive. A database that syncs while it is open can get
damaged.

### 3. Run the setup
Double-click `scripts\windows\setup_laptop.bat` in the Kosh folder. It will:
1. Ask you for a Kosh password and save it only on this laptop in `kosh.env`.
2. Install and build everything. This takes about 3 to 5 minutes the first time.
3. Add Kosh to Windows start-up, so it runs hidden every time you sign in.
4. Offer to stop the laptop sleeping while it's plugged in.
5. Turn on phone access with `tailscale serve`, which gives you a private https address.

If Tailscale shows a link to **enable HTTPS**, open it, click **Enable**, and run
`setup_laptop.bat` again. The finished setup prints your address, for example
`https://roshan-laptop.tail1234.ts.net`.

### 4. Set up the phone
1. Install **Tailscale** from the Play Store or App Store and sign in with the **same account**. Leave it switched on.
2. Open the address from step 3 in Chrome or Safari and sign in with your Kosh password.
3. Add it to your home screen. On Android, tap ⋮ and then **Install app**. On iPhone, tap Share and then **Add to Home Screen**.

From now on, tapping the Kosh icon works on mobile data or any Wi-Fi.

### 5. Optional: Ask Kosh, the private AI assistant
Double-click `scripts\windows\setup_ai.bat`. It installs Ollama and downloads the
`qwen3:8b` model (about 5 GB) so Ask Kosh can answer questions about your money,
running entirely on this laptop. Details: [AI_ASSISTANT.md](AI_ASSISTANT.md).

### 6. Optional: transactions from Gmail, three times a day
Make a Google app password (myaccount.google.com/apppasswords), then double-click
`scripts\windows\setup_gmail.bat`. Kosh then reads your bank, card, CRED and Groww alert
emails at 8 AM, 1 PM and 8 PM and books or marks them; see docs/EMAIL_IMPORT.md.

## Everyday use
- **Laptop:** open <http://127.0.0.1:8000>.
- **Phone:** tap the Kosh icon, then **+** to add an expense.
- **Stop Kosh:** double-click `scripts\windows\stop_kosh.bat`.
- **Remove auto-start:** run `scripts\windows\stop_kosh.bat --remove-autostart`.
- **Logs:** `logs\kosh.log`. They contain no amounts or descriptions.

## Keeping your history safe
- Kosh saves every entry immediately. It also makes an automatic backup every day and keeps the last 30, in `backend\backups`.
- Once a month, open **Data → Backup & restore → Export JSON** and copy the file to a pen drive or a second disk. This protects you if the laptop itself fails.
- Updates never reset your data. To update:

  ```bat
  cd %USERPROFILE%\Kosh
  scripts\windows\stop_kosh.bat
  git pull
  start.bat rebuild
  ```

  After it starts, close the window and sign out and back in, or restart, so Kosh runs hidden again.

## Moving to the cloud later
Deploy using [DEPLOY.md](DEPLOY.md). Then export JSON on the laptop and use
**Import → Merge** on the cloud copy. Merge only adds records and never deletes.

## Troubleshooting
| Problem | Fix |
|---|---|
| Phone says the site can't be reached | Check that Tailscale is on (connected) on both devices and that the laptop is awake. |
| Laptop browser can't connect | Open `logs\kosh.log`. Run `start.bat` in Command Prompt to see the error. |
| Forgot the password | Edit `kosh.env` in the Kosh folder, change the line `MYFINANCE_PASSWORD=...`, then restart Kosh. |
| Password with `!` or `%` doesn't work | Use only letters, numbers, `-` and `_`. |
