@echo off
title WhatsApp AI Bot - Panel tipo WhatsApp Web
cd /d "%~dp0"

echo ======================================================
echo   Iniciando WhatsApp AI Bot (Open Source + OpenAI)...
echo ======================================================
echo.

if not exist "node_modules" (
  echo Instalando dependencias por primera vez...
  call npm install
)

start "" http://localhost:3000
node src/server.js

pause
