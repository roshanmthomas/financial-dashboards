@echo off
REM Runs the MyFinance v29 validation (see validate_windows.ps1)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0validate_windows.ps1"
pause
