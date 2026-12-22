@echo off
cd /d "%~dp0"
set "NODE=node"
if exist "runtime\node.exe" set "NODE=runtime\node.exe"
"%NODE%" -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)" 2>nul
if errorlevel 1 (
  echo Node.js 22.13 or newer is needed. Install it from https://nodejs.org or put node.exe in the "runtime" folder.
  pause
  exit /b 1
)
if not exist "data\ready.txt" (
  echo First start: creating accounts from the Excel file in the "private" folder.
  "%NODE%" --disable-warning=ExperimentalWarning server\setup.js
  if errorlevel 1 ( pause & exit /b 1 )
)
start "" http://localhost:3000
"%NODE%" --disable-warning=ExperimentalWarning server\server.js
pause
