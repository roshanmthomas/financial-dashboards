@echo off
REM Kosh (MyFinance v29) - serves the web app and API on http://127.0.0.1:8000
REM Your data stays in backend\finance.db. Nothing is reset or overwritten.
REM
REM   start.bat            run Kosh (first run installs and builds automatically)
REM   start.bat rebuild    rebuild the web app first (normally automatic: after
REM                        a git pull the web app is rebuilt on the next start)
REM   start.bat setup      install and build only, then exit
REM   start.bat phone      also listen on your Wi-Fi network (password required)
REM
REM Settings such as MYFINANCE_PASSWORD are read from kosh.env next to this file.
setlocal
set "ROOT=%~dp0"
set "HOST=127.0.0.1"
set "MODE=%~1"
if /I "%MODE%"=="phone" set "HOST=0.0.0.0"

if exist "%ROOT%kosh.env" (
  for /f "usebackq eol=# tokens=1,* delims==" %%a in ("%ROOT%kosh.env") do set "%%a=%%b"
)

REM The code version (git commit) the web app was last built from. When the code
REM has changed since (git pull), packages are refreshed and the app is rebuilt.
set "REV="
for /f %%r in ('git -C "%ROOT%." rev-parse HEAD 2^>nul') do set "REV=%%r"
set "BUILT="
if exist "%ROOT%frontend\out\.kosh-build" set /p BUILT=<"%ROOT%frontend\out\.kosh-build"
set "CHANGED="
if defined REV if not "%REV%"=="%BUILT%" set "CHANGED=1"

REM Stop a Kosh that is already running. Left running after an update, the old program
REM would serve the new screens, and they cannot work together.
call "%ROOT%scripts\windows\stop_kosh.bat" --quiet

cd /d "%ROOT%frontend"
if not exist node_modules ( call npm ci || goto :error )
if defined CHANGED if exist out\index.html (
  echo Kosh code was updated: refreshing packages and rebuilding the web app...
  call npm ci || goto :error
)
if /I "%MODE%"=="rebuild" set "CHANGED=1"
if defined CHANGED if exist out rmdir /s /q out
if not exist out\index.html ( call npm run build || goto :error )
if defined REV > out\.kosh-build echo %REV%

cd /d "%ROOT%backend"
if not exist .venv (
  python -m venv .venv || goto :error
  call .venv\Scripts\activate.bat
  pip install -r requirements.txt || goto :error
) else (
  call .venv\Scripts\activate.bat
  if defined CHANGED pip install -q -r requirements.txt
)
if /I "%MODE%"=="setup" (
  echo Kosh is installed and built.
  goto :eof
)
if "%HOST%"=="0.0.0.0" if not defined MYFINANCE_PASSWORD (
  echo Set a password first: run scripts\windows\setup_laptop.bat, or put MYFINANCE_PASSWORD=... in kosh.env
  goto :error
)
REM Kept on one line: Windows must not read this file again after an update changed it.
echo [%date% %time%] Kosh starting on %HOST%:8000
uvicorn app.main:app --host %HOST% --port 8000 --timeout-keep-alive 75 & exit /b

:error
echo Kosh could not start. See docs\LAPTOP_SETUP.md.
if not "%KOSH_BG%"=="1" pause
exit /b 1
