@echo off
REM Stops the background Kosh server. Your data is saved continuously, so nothing is lost.
REM   --quiet   used by start.bat: no messages and no pause
taskkill /f /t /im uvicorn.exe >nul 2>&1
REM An older Kosh can also run as python.exe. Stop only a Python program that holds Kosh's port.
powershell -NoProfile -Command "Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue } | Where-Object { $_.ProcessName -match 'python|uvicorn' } | Stop-Process -Force" >nul 2>&1
if /I "%~1"=="--quiet" exit /b 0
netstat -ano | findstr /r /c:":8000 .*LISTENING" >nul && echo Kosh is still running. Restart the laptop to stop it. || echo Kosh is stopped.
if /I "%~1"=="--remove-autostart" (
  del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Kosh.vbs" >nul 2>&1
  echo Removed Kosh from Windows start-up.
)
pause
