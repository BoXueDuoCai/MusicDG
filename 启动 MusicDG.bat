@echo off
chcp 65001 >nul
title MusicDG - 聚合音乐播放器
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Python，请先安装 Python 3.10 或更高版本。
  echo 下载地址: https://www.python.org/downloads/
  pause
  exit /b 1
)

python -c "import fastapi, uvicorn, musicdl" >nul 2>nul
if errorlevel 1 (
  echo [提示] 正在安装依赖，请稍候...
  python -m pip install -r requirements.txt
  if errorlevel 1 (
    echo [错误] 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
)

echo.
echo 正在启动 MusicDG...
python app.py %*
echo.
echo MusicDG 已退出。
pause
