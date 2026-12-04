<#
  MyFinance v29 validation for Windows.
  - Python syntax check of the backend
  - Backend unit/API tests against a TEMPORARY database (your finance.db is not used)
  - Read-only integrity check of backend\finance.db if it exists
  - TypeScript check and Next.js production build
  Writes a log to validation-<timestamp>.log in the project root.
#>
$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
$log = Join-Path $root ("validation-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".log")
$results = @()

function Step($name, [scriptblock]$block) {
  Write-Host "`n=== $name ===" -ForegroundColor Cyan
  $out = & $block 2>&1
  $code = $LASTEXITCODE
  $out | Tee-Object -FilePath $log -Append | Out-Host
  $status = if ($code -eq 0) { "PASS" } else { "FAIL" }
  $script:results += [pscustomobject]@{ Step = $name; Result = $status }
  Write-Host "$name : $status" -ForegroundColor ($(if ($status -eq "PASS") { "Green" } else { "Red" }))
}

$backend = Join-Path $root "backend"
$frontend = Join-Path $root "frontend"
$py = Join-Path $backend ".venv\Scripts\python.exe"
if (-not (Test-Path $py)) {
  Write-Host "Creating backend virtual environment..."
  python -m venv (Join-Path $backend ".venv")
}
& $py -m pip install -q -r (Join-Path $backend "requirements-dev.txt") | Out-Null

Step "Python syntax" { Push-Location $backend; & $py -m compileall -q app tests; Pop-Location }

Step "Backend tests (temporary DB)" {
  Push-Location $backend
  $env:MYFINANCE_DB = $null
  & $py -m pytest -q -p no:cacheprovider
  Pop-Location
}

$db = Join-Path $backend "finance.db"
if (Test-Path $db) {
  Step "finance.db integrity (read-only)" {
    & $py (Join-Path $root "scripts\check_db.py") $db
  }
} else {
  Write-Host "`nNo backend\finance.db found; skipping database integrity check."
}

Push-Location $frontend
if (-not (Test-Path "node_modules")) { npm ci | Out-Null }
if (-not (Test-Path ".env.local")) { Copy-Item ".env.local.example" ".env.local" }
Pop-Location
Step "TypeScript check" { Push-Location $frontend; npm run typecheck; Pop-Location }
Step "Next.js production build" { Push-Location $frontend; $env:NEXT_TELEMETRY_DISABLED = "1"; npm run build; Pop-Location }

Write-Host "`n===== SUMMARY =====" -ForegroundColor Cyan
$results | Format-Table -AutoSize | Tee-Object -FilePath $log -Append | Out-Host
Write-Host "Log: $log"
if ($results.Result -contains "FAIL") { exit 1 } else { exit 0 }
