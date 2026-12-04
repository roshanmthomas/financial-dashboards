@echo off
REM Kosh (MyFinance v29) - builds the web app once, then serves app + API on one address.
REM Your data stays in backend\finance.db. Nothing is reset or overwritten.
REM   start.bat          -> this PC only (http://127.0.0.1:8000)
REM   start.bat phone    -> also reachable from your phone on the same Wi-Fi (password required)
setlocal
set HOST=127.0.0.1
if /I "%1"=="phone" set HOST=0.0.0.0

cd /d "%~dp0frontend"
if not exist node_modules ( call npm ci || goto :error )
if not exist out\index.html ( call npm run build || goto :error )

cd /d "%~dp0backend"
if not exist .venv (
  python -m venv .venv || goto :error
  call .venv\Scripts\activate.bat
  pip install -r requirements.txt || goto :error
) else (
  call .venv\Scripts\activate.bat
)
if "%HOST%"=="0.0.0.0" (
  if "%MYFINANCE_PASSWORD%"=="" (
    echo Set a password first, for example:  set MYFINANCE_PASSWORD=your-long-password
    goto :error
  )
  echo Open http://YOUR-PC-IP:8000 on your phone. Find the IP with: ipconfig
)
uvicorn app.main:app --host %HOST% --port 8000
goto :eof
:error
echo Setup failed. See docs\DEPLOY.md.
pause
