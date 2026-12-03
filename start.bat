@echo off
cd /d "%~dp0"
start "CaseCollector" /min node server.js
timeout /t 2 >nul
start "" http://localhost:7799
