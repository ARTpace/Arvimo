@echo off
setlocal
if "%~1"=="" (
  echo Usage: Set-Arvimo-DevSource.cmd ^<Arvimo worktree path^>
  exit /b 2
)
for %%I in ("%~1") do set "SOURCE_ROOT=%%~fI"
if not exist "%SOURCE_ROOT%\apps\assetvault\sketchfab-exporter-tauri\scripts\dev.mjs" (
  echo [dev] source workspace is invalid: %SOURCE_ROOT%
  exit /b 2
)
set "STATE_DIR=%~dp0_local\desktop-dev"
if not exist "%STATE_DIR%" mkdir "%STATE_DIR%"
> "%STATE_DIR%\source-root.txt" echo(%SOURCE_ROOT%
echo [dev] source workspace set to: %SOURCE_ROOT%
