@echo off
rem Shares a view-only copy of QuantumBlocks with someone on another network (Windows).
rem See docs/SHARING.md before using it.
rem - Builds the web app with the compute service switched off (VITE_COMPUTE_URL=off).
rem - Serves the build on 127.0.0.1:4173 only (vite preview, second window).
rem - Opens a temporary Cloudflare quick tunnel to it and prints a https://....trycloudflare.com link.
rem Anyone who has the link can open the page while this window is open. Close this window
rem (or press Ctrl+C) and the preview window to stop sharing; the link stops working at once.
setlocal
cd /d "%~dp0"

where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js / npm was not found. Install Node.js 22 or later, then run this again.
  pause
  exit /b 1
)

set "CLOUDFLARED="
for /f "delims=" %%i in ('where cloudflared 2^>nul') do if not defined CLOUDFLARED set "CLOUDFLARED=%%i"
if not defined CLOUDFLARED if exist "%ProgramFiles(x86)%\cloudflared\cloudflared.exe" set "CLOUDFLARED=%ProgramFiles(x86)%\cloudflared\cloudflared.exe"
if not defined CLOUDFLARED if exist "%ProgramFiles%\cloudflared\cloudflared.exe" set "CLOUDFLARED=%ProgramFiles%\cloudflared\cloudflared.exe"
if not defined CLOUDFLARED (
  echo cloudflared was not found. Install it once with:
  echo     winget install --id Cloudflare.cloudflared
  echo then run this again.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo First start: installing the web dependencies ^(npm ci^)...
  call npm ci --no-audit --no-fund || (pause & exit /b 1)
)

echo Building the shared copy ^(calculations switched off^)...
set "VITE_COMPUTE_URL=off"
call npm run build --workspace @quantumblocks/web -- --outDir dist-share --emptyOutDir || (pause & exit /b 1)
set "VITE_COMPUTE_URL="

start "QuantumBlocks shared copy (preview)" /min cmd /c "npm run preview --workspace @quantumblocks/web -- --outDir dist-share"

echo.
echo Starting the tunnel. Send your friend the https://....trycloudflare.com link printed below.
echo Close this window to stop sharing.
echo.
"%CLOUDFLARED%" tunnel --no-autoupdate --url http://127.0.0.1:4173
