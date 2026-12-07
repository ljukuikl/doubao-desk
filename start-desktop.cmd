@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required for source development. Use the EXE in release for normal use.
  pause
  exit /b 1
)
call npm.cmd start
pause
