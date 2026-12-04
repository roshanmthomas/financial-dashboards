@echo off
REM Builds (first run) and starts the MyFinance web app on http://localhost:3000
cd /d "%~dp0frontend"
if not exist .env.local copy .env.local.example .env.local >nul
if not exist node_modules (
  call npm ci || goto :error
)
if not exist .next (
  call npm run build || goto :error
)
call npm run start
goto :eof
:error
echo Setup failed. See README.md.
pause
