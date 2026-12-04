@echo off
rem Shares a view-only copy of QuantumBlocks with someone on another network (Windows).
rem See docs/SHARING.md before using it. The work is done by tools\share.ps1:
rem - builds the web app with the compute service switched off (VITE_COMPUTE_URL=off),
rem - serves the build on 127.0.0.1:4173 only, after checking that the port was free,
rem - opens a temporary Cloudflare quick tunnel and prints a https://....trycloudflare.com link.
rem Close this window (or press Ctrl+C) to stop sharing; the link stops working at once.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\share.ps1"
pause
