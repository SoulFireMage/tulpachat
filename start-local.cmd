@echo off
rem Starts Tulpa Chat on this PC and opens it in your browser.
setlocal
title Tulpa Chat
set "NODE=%ProgramFiles%\nodejs\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" -e "process.exit(parseInt(process.versions.node)<20?1:0)" >nul 2>nul
if errorlevel 1 (
  echo Tulpa Chat needs Node.js 20 or later, and it wasn't found on this PC.
  echo Install the LTS version from https://nodejs.org, then open this file again.
  echo GETTING-STARTED.md, in this folder, goes through it step by step.
  pause
  exit /b 1
)
if not defined TULPACHAT_PORT set "TULPACHAT_PORT=8787"
echo Keep this window open while you use Tulpa Chat. Close it to stop.
start "" /b powershell -NoProfile -Command "Start-Sleep 1; Start-Process 'http://127.0.0.1:%TULPACHAT_PORT%/'"
"%NODE%" "%~dp0local\server.mjs"
if errorlevel 1 pause
