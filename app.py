# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
# Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

"""MusicDG launcher: python app.py [--port 8899] [--no-browser]."""
from __future__ import annotations

import argparse
import os
import socket
import sys
import threading
import time
import urllib.request
import webbrowser

from backend import config
from backend.splash import LaunchSplash

STAGES = [
    (0.0, "正在加载 musicdl 与音源模块…"),
    (6.0, "正在初始化播放服务…"),
    (14.0, "正在预热音源客户端…"),
    (24.0, "即将就绪…"),
]


def _find_port(host: str, preferred: int) -> int:
    for port in range(preferred, preferred + 20):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind((host, port))
                return port
            except OSError:
                continue
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind((host, 0))
        return int(sock.getsockname()[1])


def _health_ok(url: str, timeout: float = 0.7) -> bool:
    try:
        with urllib.request.urlopen(f"{url}/api/health", timeout=timeout) as response:
            return response.status == 200 and b"MusicDG" in response.read(200)
    except Exception:
        return False


def _stage_for(elapsed: float) -> str:
    label = STAGES[0][1]
    for threshold, text in STAGES:
        if elapsed >= threshold:
            label = text
    return label


def main() -> int:
    parser = argparse.ArgumentParser(description="MusicDG - 聚合音乐播放器")
    parser.add_argument("--port", type=int, default=int(os.environ.get("MUSICDG_PORT", "8899")))
    parser.add_argument("--host", default=os.environ.get("MUSICDG_HOST", "127.0.0.1"))
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--no-splash", action="store_true", help="不显示启动动画窗口")
    args = parser.parse_args()

    port = _find_port(args.host, args.port)
    config.set_runtime(args.host, port)
    url = config.runtime()["base_url"]

    print("=" * 62)
    print(f"  {config.APP_NAME} v{config.APP_VERSION}  ·  聚合音乐播放器")
    print(f"  地址: {url}   数据目录: {config.DATA_DIR}")
    print("  按 Ctrl+C 退出")
    print("=" * 62)
    print("  正在启动，请稍候…", flush=True)

    splash = None if args.no_splash else LaunchSplash()
    if splash is not None and not splash.ok:
        splash = None

    import uvicorn

    server = uvicorn.Server(
        uvicorn.Config(
            "backend.api:app",
            host=args.host,
            port=port,
            log_level="warning",
            access_log=False,
            timeout_keep_alive=75,
        )
    )
    thread = threading.Thread(target=server.run, name="musicdg-uvicorn", daemon=True)
    thread.start()

    started = time.time()
    ready = False
    deadline = started + 60
    while time.time() < deadline:
        if splash:
            splash.set_status(_stage_for(time.time() - started))
            splash.pump()
        if _health_ok(url):
            ready = True
            break
        if not thread.is_alive():
            break
        time.sleep(0.06)

    if splash:
        splash.close()

    if not ready:
        print("\n[错误] 服务启动失败，请检查 data/logs/ 下的日志。")
        server.should_exit = True
        try:
            thread.join(5)
        except Exception:
            pass
        return 1

    print(f"\r  [OK] 服务已就绪: {url}       ", flush=True)
    if not args.no_browser:
        try:
            webbrowser.open(url)
        except Exception:
            print(f"  请手动打开: {url}")

    try:
        thread.join()
    except KeyboardInterrupt:
        print("\n  正在退出…")
        server.should_exit = True
        try:
            thread.join(5)
        except Exception:
            pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
