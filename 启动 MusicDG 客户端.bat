@echo off
chcp 65001 >nul
title MusicDG
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Python，请先安装 Python 3.10 或更高版本。
  pause
  exit /b 1
)

python -c "import fastapi, uvicorn, musicdl" >nul 2>nul
if errorlevel 1 (
  echo [提示] 首次运行，正在安装依赖...
  python -m pip install -r requirements.txt
  if errorlevel 1 (
    echo [错误] 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)

set MUSICDG_CLIENT=1
where pythonw >nul 2>nul
if not errorlevel 1 (
  start "" pythonw client.py %*
  exit /b 0
)

python client.py %*
if errorlevel 1 pause
