@echo off
REM Ask Kosh: install Ollama and download the local AI model. Safe to run again.
REM Everything runs on this laptop. Your questions and figures never leave it.
REM   setup_ai.bat              uses qwen3:8b (about 5.2 GB, fits an 8 GB graphics card)
REM   setup_ai.bat qwen3:4b     a lighter model if answers are slow
setlocal EnableDelayedExpansion
for %%i in ("%~dp0..\..") do set "ROOT=%%~fi\"
set "MODEL=%~1"
if "%MODEL%"=="" set "MODEL=qwen3:8b"

echo.
echo === Ask Kosh: private AI setup ===
echo Model: %MODEL%
echo.

REM 1. Find or install Ollama
call :find_ollama
if "!OLLAMA!"=="" (
  echo [1/3] Installing Ollama...
  where winget >nul 2>&1
  if errorlevel 1 (
    echo winget is not available. Download Ollama from https://ollama.com/download/windows ,
    echo install it, then run this file again.
    pause
    exit /b 1
  )
  winget install --id Ollama.Ollama -e --accept-source-agreements --accept-package-agreements
  call :find_ollama
  if "!OLLAMA!"=="" (
    echo Ollama did not install. Download it from https://ollama.com/download/windows , then run this file again.
    pause
    exit /b 1
  )
) else (
  echo [1/3] Ollama is installed: !OLLAMA!
)

REM 2. Make sure the Ollama server is running (the installer adds it to start-up)
echo.
echo [2/3] Starting Ollama...
"!OLLAMA!" list >nul 2>&1
if errorlevel 1 (
  start "" /b "!OLLAMA!" serve >nul 2>&1
  timeout /t 5 /nobreak >nul
)

REM 3. Download the model (first time only; about 5 GB for qwen3:8b)
echo.
echo [3/3] Downloading %MODEL%. This can take 5 to 20 minutes the first time...
"!OLLAMA!" pull %MODEL% || ( echo Download failed. Check the internet connection and run this file again. & pause & exit /b 1 )

REM Remember a non-default model for Kosh
if /I not "%MODEL%"=="qwen3:8b" (
  if exist "%ROOT%kosh.env" (
    findstr /v /b /c:"KOSH_OLLAMA_MODEL=" "%ROOT%kosh.env" > "%ROOT%kosh.env.tmp"
    move /y "%ROOT%kosh.env.tmp" "%ROOT%kosh.env" >nul
  )
  >> "%ROOT%kosh.env" echo KOSH_OLLAMA_MODEL=%MODEL%
  echo Saved KOSH_OLLAMA_MODEL=%MODEL% in kosh.env. Restart Kosh to use it.
)

echo.
echo Done. Open Kosh and click the sparkle button (Ask Kosh) at the top.
echo Ollama starts by itself when you sign in to Windows and only listens on this laptop.
pause
exit /b 0

:find_ollama
set "OLLAMA="
where ollama >nul 2>&1 && set "OLLAMA=ollama"
if "!OLLAMA!"=="" if exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" set "OLLAMA=%LOCALAPPDATA%\Programs\Ollama\ollama.exe"
exit /b 0
