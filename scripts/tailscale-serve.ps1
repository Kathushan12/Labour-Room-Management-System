# Serves the web app (port 5173) at this PC's fixed https://<pc>.<tailnet>.ts.net address, reachable
# only from devices signed in to the same tailnet. Skips quietly when Tailscale is not set up.
$ErrorActionPreference = 'Stop'

$tailscale = (Get-Command tailscale -ErrorAction SilentlyContinue).Source
if (-not $tailscale) {
  $installed = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
  if (Test-Path $installed) { $tailscale = $installed }
}
if (-not $tailscale) {
  Write-Host 'Tailscale is not installed; skipping. Phones on the same Wi-Fi can use the LAN address.'
  exit 0
}

$status = & $tailscale status --json | ConvertFrom-Json
if ($status.BackendState -ne 'Running') {
  Write-Host 'Tailscale is not running or not signed in; skipping.'
  exit 0
}

# The web server speaks https when WEB_HTTPS_CERT is set. Its certificate does not name the
# ts.net address, so Tailscale is told not to check it (the hop is on this PC only).
$envFile = Join-Path $PSScriptRoot '..\.env'
$https = (Test-Path $envFile) -and
  (Select-String -Path $envFile -Pattern '^\s*WEB_HTTPS_CERT\s*=\s*\S' -Quiet)
$target = if ($https) { 'https+insecure://127.0.0.1:5173' } else { 'http://127.0.0.1:5173' }

& $tailscale serve --bg $target
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "LRMS for phones: https://$($status.Self.DNSName.TrimEnd('.'))"
