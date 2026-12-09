@echo off
chcp 65001 >nul
title AURA AI — установка модели
where ollama >nul 2>nul
if errorlevel 1 (
  echo Ollama не найдена.
  echo Скачайте и установите её: https://ollama.com/download/windows
  echo Затем снова запустите этот файл.
  pause
  exit /b 1
)
echo.
echo Сейчас будет загружена модель Qwen 3 4B (примерно 2.5 ГБ).
echo Для загрузки требуется подключение к интернету.
echo.
ollama pull qwen3:4b
if errorlevel 1 (
  echo.
  echo Не удалось загрузить модель. Проверьте интернет и повторите попытку.
  pause
  exit /b 1
)
echo.
echo Модель установлена. Теперь запустите start.bat
pause
