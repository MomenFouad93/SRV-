@echo off
cd /d "%~dp0"
set "NODE=node"
if exist "runtime\node.exe" set "NODE=runtime\node.exe"
start "" http://localhost:3000
"%NODE%" --disable-warning=ExperimentalWarning server\demo.js
pause
