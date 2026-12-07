@echo off
setlocal
set "DEV_HOME=%~dp0"
set "STATE_DIR=%DEV_HOME%_local\desktop-dev"
set "SOURCE_ROOT=%DEV_HOME%"
set "SOURCE_FILE=%STATE_DIR%\source-root.txt"
if exist "%SOURCE_FILE%" set /p SOURCE_ROOT=<"%SOURCE_FILE%"
if /i "%~1"=="--console" goto run
wscript.exe //nologo "%DEV_HOME%Start-Arvimo-Dev.vbs"
exit /b
:run
if not exist "%SOURCE_ROOT%\apps\assetvault\sketchfab-exporter-tauri\scripts\dev.mjs" (
  echo [dev] source workspace is invalid: %SOURCE_ROOT%
  echo [dev] run Set-Arvimo-DevSource.cmd with an Arvimo worktree path.
  exit /b 2
)
if not exist "%STATE_DIR%" mkdir "%STATE_DIR%"
if exist "%STATE_DIR%\dev-instance.json" (
  powershell.exe -NoProfile -Command "$o=Get-Content -LiteralPath '%STATE_DIR%\dev-instance.json' -Raw -ErrorAction Stop|ConvertFrom-Json;$p=Get-CimInstance Win32_Process -Filter ('ProcessId='+[int]$o.pid) -ErrorAction Stop;if($p.CommandLine -like '*dev.mjs*'){exit 0};exit 1" >nul 2>&1
  if not errorlevel 1 exit /b 0
)
set "PATH=%SystemRoot%\System32;%PATH%"
set "ARVIMO_DEV_APP_DATA=%STATE_DIR%"
set "ARVIMO_DEV_TOOLS_ROOT=%DEV_HOME%"
if exist "%DEV_HOME%apps\assetvault\sketchfab-exporter-tauri\src-tauri\binaries\node-x86_64-pc-windows-msvc.exe" set "ARVIMO_DEV_NODE_EXE=%DEV_HOME%apps\assetvault\sketchfab-exporter-tauri\src-tauri\binaries\node-x86_64-pc-windows-msvc.exe"
if exist "%DEV_HOME%apps\assetvault\node_modules\better-sqlite3" set "AV_SQLITE_MODULE=%DEV_HOME%apps\assetvault\node_modules\better-sqlite3"
cd /d "%SOURCE_ROOT%"
echo [dev] source workspace: %SOURCE_ROOT% >> "%STATE_DIR%\dev.log"
node apps\assetvault\sketchfab-exporter-tauri\scripts\dev.mjs >> "%STATE_DIR%\dev.log" 2>&1
