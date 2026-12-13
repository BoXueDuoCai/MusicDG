# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
# Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

"""Runtime paths, constants and first-run bootstrap for MusicDG.

Importing this module patches platformdirs *before* musicdl is imported, so
musicdl's logger writes into the app's own ``data/logs`` directory instead of
somewhere else on the machine.
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any

APP_NAME = "MusicDG"
APP_VERSION = "1.0.0"

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
LOG_DIR = DATA_DIR / "logs"
COVER_CACHE_DIR = DATA_DIR / "covers"
HLS_CACHE_DIR = DATA_DIR / "hls_cache"
WORK_DIR = DATA_DIR / "work"
DOWNLOAD_DIR = BASE_DIR / "downloads"

for _p in (DATA_DIR, LOG_DIR, COVER_CACHE_DIR, HLS_CACHE_DIR, WORK_DIR, DOWNLOAD_DIR):
    _p.mkdir(parents=True, exist_ok=True)


def bootstrap_environment() -> None:
    """Point third-party libraries at writable app-local directories."""
    os.environ.setdefault("PYTHONIOENCODING", "utf-8")
    try:
        import platformdirs

        platformdirs.user_log_dir = lambda *a, **k: str(LOG_DIR)  # type: ignore[assignment]
        platformdirs.user_data_dir = lambda *a, **k: str(DATA_DIR)  # type: ignore[assignment]
        platformdirs.user_cache_dir = lambda *a, **k: str(COVER_CACHE_DIR)  # type: ignore[assignment]
    except Exception:
        pass


bootstrap_environment()

# ---------------------------------------------------------------------------
# Runtime address (the actual port may differ from 8899 when it is occupied)
# ---------------------------------------------------------------------------

RUNTIME: dict[str, Any] = {
    "host": "127.0.0.1",
    "port": 8899,
    "base_url": "http://127.0.0.1:8899",
    "configured": False,
}


def set_runtime(host: str, port: int) -> dict[str, Any]:
    display_host = "127.0.0.1" if host in {"", "0.0.0.0", "::"} else host
    RUNTIME.update(
        {
            "host": host,
            "display_host": display_host,
            "port": int(port),
            "base_url": f"http://{display_host}:{int(port)}",
            "configured": True,
        }
    )
    return dict(RUNTIME)


def runtime() -> dict[str, Any]:
    return dict(RUNTIME)


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------

DEFAULT_SETTINGS = {
    "download_dir": str(DOWNLOAD_DIR),
    "search_size": 5,
    "source_timeout": 35,
    "resolve_timeout": 25,
    "max_concurrent_downloads": 3,
    "chunk_size": 262144,
    "theme": "dark",
    "accent": "violet",
    "merge_duplicates": True,
    "embed_tags": True,
    "save_lyrics": True,
    "last_volume": 0.82,
    "enabled_sources": [],  # empty means "use catalog defaults"
    "recent_keywords": [],
}

# Sources that need cookies / tokens to reach full playback.
AUTH_SOURCES = {
    "AppleMusicClient": "未配置 media-user-token 时仅能试听 30 秒片段",
    "SpotifyMusicClient": "需要 Spotify Cookie，通常只能获取元数据",
    "TIDALMusicClient": "需要 TIDAL 账号 Cookie",
    "QobuzMusicClient": "需要 Qobuz 账号 Token",
    "GDStudioMusicClient": "聚合网关，部分子源需要 Cookie",
    "SunoMusicClient": "需要 Suno 账号 Cookie",
}

# API request headers used by our own proxy when no per-song headers exist.
FALLBACK_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"
    ),
    "Accept": "*/*",
}

LOSSLESS_EXTS = {"flac", "wav", "alac", "ape", "wv", "tta", "dsf", "dff", "aiff", "aif"}
