@echo off
chcp 65001 >nul
cd /d "%~dp0"
title AURA AI
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js не найден. Установите Node.js LTS: https://nodejs.org/en/download/
  pause
  exit /b 1
)
echo.
echo  ==================================
echo        A U R A   A I
echo  ==================================
echo.
where ollama >nul 2>nul
if errorlevel 1 (
  echo [ВНИМАНИЕ] Ollama не найдена в PATH.
  echo Установите Ollama: https://ollama.com/download/windows
  echo После установки запустите install-model.bat
  echo.
) else (
  echo Ollama обнаружена.
)
echo Открываю AURA AI в браузере...
start "" "http://localhost:3000"
echo.
echo Чтобы остановить сервер, нажмите Ctrl+C.
echo.
if exist .env (
  node --env-file=.env server.mjs
) else (
  node server.mjs
)
pause
