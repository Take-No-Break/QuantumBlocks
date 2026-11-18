@echo off
rem Starts QuantumBlocks on this PC and opens it in the default browser (Windows).
rem - Web app: http://localhost:5173 (Vite dev server, this window)
rem - Compute service (Tier B/C): http://127.0.0.1:8765 (second window), if it is installed
rem Close the windows (or press Ctrl+C) to stop. Nothing is sent outside this PC.
setlocal
cd /d "%~dp0"

where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js / npm was not found. Install Node.js 22 or later, then run this again.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo First start: installing the web dependencies ^(npm ci^)...
  call npm ci --no-audit --no-fund || (pause & exit /b 1)
)

if exist "services\compute\.venv\Scripts\python.exe" (
  start "QuantumBlocks compute service" /min "services\compute\.venv\Scripts\python.exe" -m quantumblocks_compute serve --port 8765
) else (
  echo The compute service is not installed ^(see CONTRIBUTING.md^). Tier A and the builder work without it.
)

rem Open the browser once the dev server has had a moment to start.
start "" /b cmd /c "timeout /t 4 /nobreak >nul & start http://localhost:5173/"
call npm run dev
