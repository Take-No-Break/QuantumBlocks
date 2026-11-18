# Shares a view-only copy of QuantumBlocks through a Cloudflare quick tunnel (docs/SHARING.md).
# Called by share-quantumblocks.cmd. The tunnel is opened only after this run has proved that the
# preview server it started is the one answering on 127.0.0.1:4173 (a fresh random token served
# from dist-share), so an unrelated local service on that port is never exposed.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$port = 4173
$local = "http://127.0.0.1:$port"

function Fail([string]$message) {
  Write-Host "error: $message" -ForegroundColor Red
  exit 1
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { Fail 'Node.js / npm was not found. Install Node.js 22 or later, then run this again.' }

$cloudflared = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
foreach ($candidate in @("${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe", "$env:ProgramFiles\cloudflared\cloudflared.exe")) {
  if (-not $cloudflared -and (Test-Path $candidate)) { $cloudflared = $candidate }
}
if (-not $cloudflared) { Fail 'cloudflared was not found. Install it once with: winget install --id Cloudflare.cloudflared' }

# Refuse to start if anything already listens on the port: the tunnel must reach our preview only.
if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
  Fail "port $port is already in use by another program. Close it (or an earlier shared copy) and run this again."
}

if (-not (Test-Path node_modules)) {
  Write-Host 'First start: installing the web dependencies (npm ci)...'
  & npm ci --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { Fail 'npm ci failed.' }
}

Write-Host 'Building the shared copy (calculations switched off)...'
$env:VITE_COMPUTE_URL = 'off'
try {
  & npm run build --workspace '@quantumblocks/web' -- --outDir dist-share --emptyOutDir
  if ($LASTEXITCODE -ne 0) { Fail 'the build failed.' }
} finally {
  Remove-Item Env:VITE_COMPUTE_URL -ErrorAction SilentlyContinue
}

$token = [guid]::NewGuid().ToString('N')
Set-Content -Path 'apps/web/dist-share/share-token.txt' -Value $token -NoNewline -Encoding ascii

$preview = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', 'npm run preview --workspace @quantumblocks/web -- --outDir dist-share' `
  -WindowStyle Minimized -PassThru
try {
  $ready = $false
  for ($i = 0; $i -lt 60 -and -not $ready; $i++) {
    Start-Sleep -Milliseconds 500
    if ($preview.HasExited) { Fail 'the preview server stopped while starting (see its output above).' }
    try {
      $answer = Invoke-WebRequest -Uri "$local/share-token.txt" -UseBasicParsing -TimeoutSec 2
      if ($answer.Content.Trim() -eq $token) { $ready = $true }
    } catch { }
  }
  if (-not $ready) { Fail "the preview server did not serve this build on $local within 30 seconds." }

  Write-Host ''
  Write-Host 'Starting the tunnel. Send your friend the https://....trycloudflare.com link printed below.'
  Write-Host 'Anyone with the link can view the page while this window is open. Close this window to stop sharing.'
  Write-Host ''
  & $cloudflared tunnel --no-autoupdate --url $local
} finally {
  if (-not $preview.HasExited) { & taskkill.exe /PID $preview.Id /T /F | Out-Null }
}
