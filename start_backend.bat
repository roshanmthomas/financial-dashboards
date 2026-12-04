@echo off
REM Starts the MyFinance API on http://127.0.0.1:8000 using backend\finance.db
cd /d "%~dp0backend"
if not exist .venv (
  python -m venv .venv || goto :error
  call .venv\Scripts\activate.bat
  pip install -r requirements.txt || goto :error
) else (
  call .venv\Scripts\activate.bat
)
uvicorn app.main:app --host 127.0.0.1 --port 8000
goto :eof
:error
echo Setup failed. See README.md.
pause
