@echo off
REM Kosh laptop setup: password, auto-start at Windows sign-in, and phone access through Tailscale.
REM Safe to run again. It never touches backend\finance.db.
setlocal EnableDelayedExpansion
for %%i in ("%~dp0..\..") do set "ROOT=%%~fi\"
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "LAUNCHER=%STARTUP%\Kosh.vbs"

echo.
echo === Kosh laptop setup ===
echo Folder: %ROOT%
echo.

REM 1. Password (stored only on this laptop, in kosh.env)
if exist "%ROOT%kosh.env" (
  echo [1/5] Password already set in kosh.env. Edit that file to change it.
) else (
  echo [1/5] Choose a password for Kosh. Use 12 or more letters, numbers, - or _.
  set /p "PW=Password: "
  if "!PW!"=="" (
    echo No password entered. Run this file again.
    pause
    exit /b 1
  )
  > "%ROOT%kosh.env" echo # Kosh settings for this laptop. Never share or upload this file.
  >> "%ROOT%kosh.env" echo MYFINANCE_PASSWORD=!PW!
  echo Saved.
)

REM 2. Install and build (first time takes a few minutes)
echo.
echo [2/5] Installing and building Kosh...
call "%ROOT%start.bat" setup || ( echo Setup failed. & pause & exit /b 1 )

REM 3. Start automatically, hidden, whenever you sign in to Windows
echo.
echo [3/5] Adding Kosh to Windows start-up...
if not exist "%ROOT%logs" mkdir "%ROOT%logs"
> "%LAUNCHER%" echo Set sh = CreateObject("WScript.Shell"^)
>> "%LAUNCHER%" echo sh.CurrentDirectory = "%ROOT%"
>> "%LAUNCHER%" echo sh.Run "cmd /c set KOSH_BG=1&& start.bat >> logs\kosh.log 2>&1", 0, False
echo Added: %LAUNCHER%

REM 4. Keep the laptop awake while plugged in
echo.
set /p "AWAKE=[4/5] Stop the laptop sleeping while it is plugged in? (Y/N): "
if /I "!AWAKE!"=="Y" (
  powercfg /change standby-timeout-ac 0
  echo Done. Closing the lid may still sleep it: Control Panel ^> Power Options ^> Choose what closing the lid does ^> Plugged in: Do nothing.
)

REM 5. Phone access over mobile data via Tailscale
echo.
echo [5/5] Phone access...
where tailscale >nul 2>&1
if errorlevel 1 (
  if exist "%ProgramFiles%\Tailscale\tailscale.exe" (set "TS=%ProgramFiles%\Tailscale\tailscale.exe") else set "TS="
) else set "TS=tailscale"
if "!TS!"=="" (
  echo Tailscale is not installed yet. Install it from https://tailscale.com/download, sign in,
  echo then run this file again to finish phone access.
) else (
  "!TS!" serve --bg 8000
  echo.
  echo If Tailscale printed a link to enable HTTPS, open it, click Enable, then run this file again.
  echo Your phone address is shown above, like https://your-laptop.your-tailnet.ts.net
)

REM Start Kosh now in the background
tasklist /fi "imagename eq uvicorn.exe" | find /i "uvicorn.exe" >nul || start "" wscript.exe "%LAUNCHER%"
echo.
echo All set. On this laptop open http://127.0.0.1:8000
echo Kosh now starts by itself whenever you sign in to Windows.
echo Optional: run scripts\windows\setup_ai.bat to set up Ask Kosh, the private AI assistant.
pause
