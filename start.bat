@echo off
cd /d "%~dp0"
title SHINY CLEAN Server
echo ============================================
echo   SHINY CLEAN - Local Server
echo ============================================
echo Open in browser:  http://localhost:3000
echo LAN access:       http://^<PC-IP^>:3000
echo.
node --no-warnings server.mjs
pause
