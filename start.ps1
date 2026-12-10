# Lance le moteur + l'interface Studio Créatif
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$engine = Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue
if (-not $engine) {
  Write-Host "Demarrage du moteur (port 8787)..."
  Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd `"$PSScriptRoot`"; npm run engine"
  Start-Sleep -Seconds 2
} else {
  Write-Host "Moteur deja en marche."
}

$ui = Get-NetTCPConnection -LocalPort 1420 -State Listen -ErrorAction SilentlyContinue
if (-not $ui) {
  Write-Host "Demarrage de l'interface (port 1420)..."
  Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd `"$PSScriptRoot`"; npm run dev"
  Start-Sleep -Seconds 3
} else {
  Write-Host "Interface deja en marche."
}

Write-Host "Ouverture de http://127.0.0.1:1420"
Start-Process "http://127.0.0.1:1420"
