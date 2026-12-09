@echo off
REM Kosh: read transactions from your Gmail alert emails at 8 AM, 1 PM and 8 PM. Safe to run again.
REM Needs a Google "app password" (16 letters). Steps: docs\EMAIL_IMPORT.md
REM The address and app password are saved only in kosh.env on this laptop.
setlocal EnableDelayedExpansion
for %%i in ("%~dp0..\..") do set "ROOT=%%~fi\"
set "ENV=%ROOT%kosh.env"

echo.
echo === Kosh: transactions from Gmail ===
echo.
echo Before you start, make an app password:
echo   1. Open https://myaccount.google.com/apppasswords  (2-Step Verification must be on)
echo   2. App name: Kosh  then press Create
echo   3. Copy the 16-letter password it shows
echo.
set /p "ADDR=Your Gmail address: "
if "!ADDR!"=="" ( echo No address entered. & pause & exit /b 1 )
set /p "APW=Paste the app password (spaces are fine): "
if "!APW!"=="" ( echo No password entered. & pause & exit /b 1 )
set "APW=!APW: =!"

REM Keep every other line of kosh.env; replace only the Gmail lines.
if exist "%ENV%" (
  findstr /v /b /c:"KOSH_GMAIL_ADDRESS=" /c:"KOSH_GMAIL_APP_PASSWORD=" "%ENV%" > "%ENV%.tmp"
  move /y "%ENV%.tmp" "%ENV%" >nul
) else (
  > "%ENV%" echo # Kosh settings for this laptop. Never share or upload this file.
)
>> "%ENV%" echo KOSH_GMAIL_ADDRESS=!ADDR!
>> "%ENV%" echo KOSH_GMAIL_APP_PASSWORD=!APW!
echo Saved in kosh.env.

REM Check the password works before restarting Kosh.
echo.
echo Checking Gmail...
set "PY=%ROOT%backend\.venv\Scripts\python.exe"
if not exist "!PY!" set "PY=python"
"!PY!" -c "import imaplib,sys; c=imaplib.IMAP4_SSL('imap.gmail.com',993,timeout=30); c.login(sys.argv[1],sys.argv[2]); c.logout(); print('Gmail accepted the app password.')" "!ADDR!" "!APW!"
if errorlevel 1 (
  echo.
  echo Gmail did not accept it. Check the address, make a new app password, and run this file again.
  pause
  exit /b 1
)

REM Restart Kosh so it picks up the new settings. It checks email straight away.
echo.
echo Restarting Kosh...
taskkill /f /t /im uvicorn.exe >nul 2>&1
set "LAUNCHER=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Kosh.vbs"
if exist "%LAUNCHER%" (
  start "" wscript.exe "%LAUNCHER%"
  echo Kosh restarted in the background.
) else (
  echo Kosh is not set to start with Windows. Start it with start.bat.
)
echo.
echo Done. Open Kosh ^> Email Inbox. Kosh checks your email now and then at 8 AM, 1 PM and 8 PM
echo whenever the laptop is on. A check missed while the laptop was off runs when Kosh starts.
pause
