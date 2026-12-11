# Redémarre le moteur Studio (8787). Si le port est fantôme Windows, bascule sur 8788.
$ErrorActionPreference = "SilentlyContinue"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Get-CimInstance Win32_Process -Filter "Name='python.exe'" | ForEach-Object {
  if ($_.CommandLine -match "uvicorn app.main") {
    cmd /c "taskkill /F /T /PID $($_.ProcessId)" | Out-Null
  }
}
Start-Sleep -Seconds 2

$port = 8787
$held = Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue
if ($held) {
  Write-Host "Port 8787 encore verrouille (PID fantome). Demarrage sur 8788."
  Write-Host "Dans un autre terminal UI: `$env:VITE_STUDIO_API='http://127.0.0.1:8788'; npm run dev"
  $port = 8788
}

$py = Join-Path $Root "backend\.venv\Scripts\python.exe"
if (-not (Test-Path $py)) { throw "Venv introuvable: $py" }

Write-Host "Moteur sur http://127.0.0.1:$port"
& $py -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port $port --reload
