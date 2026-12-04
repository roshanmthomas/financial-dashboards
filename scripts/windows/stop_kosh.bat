@echo off
REM Stops the background Kosh server. Your data is saved continuously, so nothing is lost.
taskkill /f /t /im uvicorn.exe >nul 2>&1 && echo Kosh stopped. || echo Kosh was not running.
if /I "%~1"=="--remove-autostart" (
  del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Kosh.vbs" >nul 2>&1
  echo Removed Kosh from Windows start-up.
)
pause
