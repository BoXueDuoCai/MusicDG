#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
if ! command -v python3 >/dev/null 2>&1; then
  echo "未检测到 python3，请先安装 Python 3.10+"
  exit 1
fi
python3 -c "import fastapi, uvicorn, musicdl" 2>/dev/null || python3 -m pip install -r requirements.txt
exec python3 app.py "$@"
