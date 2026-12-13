# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
# Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

"""MusicDG desktop client launcher.

Starts the local MusicDG server and opens the UI in a dedicated Chromium
application window (Edge/Chrome ``--app`` mode), so it looks and behaves like a
desktop music player: no address bar, no tabs, its own taskbar window and
profile.

Usage:
    python client.py                 # start server + app window
    python client.py --port 8899
    python client.py --browser "C:\\...\\msedge.exe"
    python client.py --no-window     # server only (for debugging)
"""
from __future__ import annotations

import argparse
import ctypes
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import traceback
import urllib.request
import webbrowser
from pathlib import Path

from backend import config
from backend.splash import LaunchSplash

LOG_PATH = config.LOG_DIR / "client.log"


def log(message: str) -> None:
    try:
        with open(LOG_PATH, "a", encoding="utf-8") as fp:
            fp.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {message}\n")
    except Exception:
        pass


def redirect_streams() -> None:
    """pythonw.exe has no stdout/stderr; give logging a real file to write to."""
    if sys.stdout is not None and sys.stderr is not None:
        return
    try:
        stream = open(LOG_PATH, "a", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = stream
        if sys.stderr is None:
            sys.stderr = stream
    except Exception:
        pass


def message_box(text: str, title: str = "MusicDG") -> None:
    if os.name != "nt":
        return
    try:
        ctypes.windll.user32.MessageBoxW(None, text, title, 0x10)
    except Exception:
        pass


def hide_console() -> None:
    if os.name != "nt":
        return
    if os.environ.get("MUSICDG_CLIENT") != "1":
        return
    try:
        hwnd = ctypes.windll.kernel32.GetConsoleWindow()
        if hwnd:
            ctypes.windll.user32.ShowWindow(hwnd, 0)
    except Exception:
        pass


def find_free_port(host: str, preferred: int) -> int:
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


def health_ok(url: str, timeout: float = 0.8) -> bool:
    try:
        with urllib.request.urlopen(f"{url}/api/health", timeout=timeout) as response:
            return response.status == 200 and b"MusicDG" in response.read(200)
    except Exception:
        return False


def find_running_instance(host: str, start_port: int) -> str | None:
    for port in range(start_port, start_port + 20):
        url = f"http://{host}:{port}"
        if health_ok(url):
            return url
    return None


def find_browser(explicit: str | None = None) -> str | None:
    if explicit:
        path = Path(explicit).expanduser()
        if path.exists():
            return str(path)
    if shutil.which("msedge"):
        return shutil.which("msedge")
    if shutil.which("chrome"):
        return shutil.which("chrome")
    if shutil.which("chromium"):
        return shutil.which("chromium")
    if shutil.which("google-chrome"):
        return shutil.which("google-chrome")

    windows_candidates = [
        Path(os.environ.get("PROGRAMFILES(X86)", "C:/Program Files (x86)")) / "Microsoft/Edge/Application/msedge.exe",
        Path(os.environ.get("PROGRAMFILES", "C:/Program Files")) / "Microsoft/Edge/Application/msedge.exe",
        Path(os.environ.get("PROGRAMFILES", "C:/Program Files")) / "Google/Chrome/Application/chrome.exe",
        Path(os.environ.get("PROGRAMFILES(X86)", "C:/Program Files (x86)")) / "Google/Chrome/Application/chrome.exe",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Google/Chrome/Application/chrome.exe",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Microsoft/Edge/Application/msedge.exe",
    ]
    mac_candidates = [
        Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
        Path("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
        Path("/Applications/Chromium.app/Contents/MacOS/Chromium"),
    ]
    for candidate in windows_candidates + mac_candidates:
        try:
            if candidate.is_file():
                return str(candidate)
        except OSError:
            continue
    return None


def start_server(host: str, port: int):
    """Start uvicorn in a thread; returns immediately (no health wait)."""
    import uvicorn

    config.set_runtime(host, port)
    config_ = uvicorn.Config(
        "backend.api:app",
        host=host,
        port=port,
        log_level="warning",
        access_log=False,
        timeout_keep_alive=75,
    )
    server = uvicorn.Server(config_)
    thread = threading.Thread(target=server.run, name="musicdg-server", daemon=True)
    thread.start()
    return server, config.runtime()["base_url"], thread


def wait_for_server(url: str, thread: threading.Thread, splash: LaunchSplash | None, timeout: float = 60.0) -> bool:
    started = time.time()
    stages = [
        (0.0, "正在加载 musicdl 与音源模块…"),
        (6.0, "正在初始化播放服务…"),
        (14.0, "正在预热音源客户端…"),
        (24.0, "即将就绪…"),
    ]
    while time.time() - started < timeout:
        if splash:
            label = stages[0][1]
            for threshold, text in stages:
                if time.time() - started >= threshold:
                    label = text
            splash.set_status(label)
            splash.pump()
        if health_ok(url, timeout=0.6):
            return True
        if not thread.is_alive():
            return False
        time.sleep(0.06)
    return False


def open_app_window(browser: str, url: str) -> subprocess.Popen:
    profile = config.DATA_DIR / "client-profile"
    profile.mkdir(parents=True, exist_ok=True)
    args = [
        browser,
        f"--app={url}",
        f"--user-data-dir={profile}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-mode",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-features=Translate,msEdgeSidebarV2,msEdgeCollections,msEdgeShoppingAssistant",
        "--disable-extensions",
        "--window-size=1440,940",
    ]
    log("launching browser: " + " ".join(args))
    creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    return subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=creationflags)


def run(args: argparse.Namespace) -> int:
    host = args.host
    running = find_running_instance(host, args.port)
    server = None
    server_thread = None
    splash = None
    if running:
        url = running
        try:
            config.set_runtime(host, int(url.rsplit(":", 1)[-1]))
        except Exception:
            pass
        log(f"reusing running MusicDG at {url}")
    else:
        port = find_free_port(host, args.port)
        config.set_runtime(host, port)
        url = config.runtime()["base_url"]
        if not args.no_splash and not args.no_window:
            splash = LaunchSplash()
            if not splash.ok:
                splash = None
        try:
            server, url, server_thread = start_server(host, port)
            if not wait_for_server(url, server_thread, splash):
                if splash:
                    splash.close()
                log("server failed to start")
                message_box("MusicDG 后端启动失败，请查看 data\\logs\\client.log", "MusicDG 启动失败")
                if server:
                    server.should_exit = True
                return 1
        finally:
            if splash:
                splash.close()
        log(f"server started at {url}")

    if args.no_window:
        print(f"MusicDG {url}  (Ctrl+C 停止)")
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
        finally:
            if server:
                server.should_exit = True
                if server_thread:
                    server_thread.join(5)
        return 0

    browser = find_browser(args.browser)
    if browser:
        process = open_app_window(browser, url)
        try:
            process.wait()
        except KeyboardInterrupt:
            try:
                process.terminate()
            except Exception:
                pass
    else:
        log("no Chromium browser found; falling back to the default browser")
        webbrowser.open(url)
        print(f"MusicDG 已在默认浏览器打开：{url}（按 Ctrl+C 退出）")
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass

    if server:
        server.should_exit = True
        if server_thread:
            server_thread.join(5)
        else:
            time.sleep(0.4)
    return 0


def main() -> int:
    redirect_streams()
    parser = argparse.ArgumentParser(description="MusicDG 桌面客户端")
    parser.add_argument("--port", type=int, default=int(os.environ.get("MUSICDG_PORT", "8899")))
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--browser", default=None, help="指定 Edge/Chrome 可执行文件路径")
    parser.add_argument("--no-window", action="store_true", help="只启动后端，不打开客户端窗口")
    parser.add_argument("--no-splash", action="store_true", help="不显示启动动画窗口")
    parser.add_argument("--keep-console", action="store_true", help="保留控制台窗口（调试用）")
    args = parser.parse_args()

    if not args.keep_console:
        hide_console()

    try:
        return run(args)
    except Exception as err:
        log("FATAL: " + traceback.format_exc())
        message_box(f"MusicDG 启动失败：\n\n{err}\n\n详细信息见 data\\logs\\client.log", "MusicDG 启动失败")
        return 1


if __name__ == "__main__":
    sys.exit(main())
