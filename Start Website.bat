@echo off
setlocal
title Fifty Shades of System Design - reader
cd /d "%~dp0website"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed. Get the LTS version from https://nodejs.org and run this again.
  echo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo.
  echo   First run: installing dependencies ^(one time, needs internet^)...
  call npm install --no-audit --no-fund
  if errorlevel 1 ( pause & exit /b 1 )
)

echo.
echo   Building the site from the book's Markdown...
node build.mjs
if errorlevel 1 ( pause & exit /b 1 )

node serve.mjs --open %*
pause
