# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
# Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

"""Music source catalog + musicdl client factory."""
from __future__ import annotations

import random
import re
import threading
import time
from typing import Any, Callable

from . import config

# Import side effects are patched by config.bootstrap_environment().
from musicdl.modules import MusicClientBuilder  # noqa: E402
from musicdl.modules.utils import LoggerHandle  # noqa: E402
import musicdl.modules.sources.base as _musicdl_base  # noqa: E402


class _FastUserAgent:
    """musicdl builds three UserAgent() objects per client; fake_useragent's
    constructor parses a data file every time (~0.45s). Build 39 sources and
    that alone costs 20s. A tiny cached pool is indistinguishable in practice.
    """

    _AGENTS = (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:126.0) Gecko/20100101 Firefox/126.0",
    )

    @property
    def random(self) -> str:
        return random.choice(self._AGENTS)


_musicdl_base.UserAgent = _FastUserAgent  # type: ignore[assignment]

GROUP_ORDER = ["china", "global", "audio", "aggregator", "mods", "thirdparty"]

GROUP_LABELS = {
    "china": "华语平台",
    "global": "国际 / 独立",
    "audio": "有声 / 电台",
    "aggregator": "聚合网关",
    "mods": "Mod 音源",
    "thirdparty": "第三方下载站",
}

PRIORITY_RANK = {
    "AppleMusicClient": 0,
    "NeteaseMusicClient": 1,
    "KugouMusicClient": 2,
    "QQMusicClient": 3,
}

# (key, chinese name, group, default_enabled)
_SOURCE_ROWS: list[tuple[str, str, str, bool]] = [
    # 华语平台
    ("BilibiliMusicClient", "哔哩哔哩音乐", "china", True),
    ("BodianMusicClient", "波点音乐", "china", True),
    ("FiveSingMusicClient", "5SING 音乐", "china", True),
    ("KugouMusicClient", "酷狗音乐", "china", True),
    ("KuwoMusicClient", "酷我音乐", "china", True),
    ("MiguMusicClient", "咪咕音乐", "china", True),
    ("MOOVMusicClient", "摩音符 MOOV", "china", True),
    ("NeteaseMusicClient", "网易云音乐", "china", True),
    ("QianqianMusicClient", "千千音乐", "china", True),
    ("QQMusicClient", "QQ 音乐", "china", True),
    ("SodaMusicClient", "汽水音乐", "china", True),
    ("StreetVoiceMusicClient", "街声", "china", True),
    # 国际 / 独立
    ("AppleMusicClient", "苹果音乐", "global", True),
    ("AudiusMusicClient", "Audius", "global", True),
    ("CCMixterMusicClient", "ccMixter", "global", True),
    ("DeezerMusicClient", "Deezer", "global", True),
    ("FMAMusicClient", "FMA 自由音乐网", "global", True),
    ("JamendoMusicClient", "Jamendo", "global", True),
    ("JooxMusicClient", "JOOX", "global", True),
    ("JioSaavnMusicClient", "JioSaavn", "global", True),
    ("OpenGameArtMusicClient", "OpenGameArt", "global", True),
    ("QobuzMusicClient", "Qobuz", "global", True),
    ("SoundCloudMusicClient", "SoundCloud", "global", True),
    ("SpotifyMusicClient", "Spotify", "global", True),
    ("SunoMusicClient", "Suno AI 音乐", "global", True),
    ("TIDALMusicClient", "TIDAL", "global", True),
    ("WikimediaCommonsMusicClient", "维基共享资源", "global", True),
    ("YouTubeMusicClient", "YouTube Music", "global", True),
    # 有声 / 电台
    ("ITunesMusicClient", "苹果播客", "audio", True),
    ("LizhiMusicClient", "荔枝 FM", "audio", True),
    ("LRTSMusicClient", "懒人听书", "audio", True),
    ("QingtingMusicClient", "蜻蜓 FM", "audio", True),
    ("XimalayaMusicClient", "喜马拉雅", "audio", True),
    # 聚合网关
    ("GDStudioMusicClient", "GD 音乐台", "aggregator", True),
    ("JBSouMusicClient", "煎饼搜", "aggregator", True),
    ("MP3JuiceMusicClient", "MP3 Juice", "aggregator", True),
    ("MyFreeMP3MusicClient", "MyFreeMP3", "aggregator", True),
    ("TuneHubMusicClient", "TuneHub", "aggregator", True),
    ("XiaoBaiMusicClient", "小白音乐", "aggregator", True),
    # 第三方下载站（默认不加载）
    ("BuguyyMusicClient", "布谷音乐", "thirdparty", False),
    ("FangpiMusicClient", "放屁音乐", "thirdparty", False),
    ("FiveSongMusicClient", "5Song 无损音乐", "thirdparty", False),
    ("GequbaoMusicClient", "歌曲宝", "thirdparty", False),
    ("GequhaiMusicClient", "歌曲海", "thirdparty", False),
    ("GequkeMusicClient", "歌曲客", "thirdparty", False),
    ("HTQYYMusicClient", "好听轻音乐网", "thirdparty", False),
    ("HeishanMusicClient", "黑山音乐", "thirdparty", False),
    ("KKWSMusicClient", "开开无损音乐", "thirdparty", False),
    ("LeedodoMusicClient", "乐多多轻音乐", "thirdparty", False),
    ("MituMusicClient", "米兔音乐", "thirdparty", False),
    ("MGMP3MusicClient", "木瓜音乐", "thirdparty", False),
    ("SgogoMusicClient", "搜歌网", "thirdparty", False),
    ("TwoT58MusicClient", "爱听音乐网", "thirdparty", False),
    ("XiagebaMusicClient", "下歌吧", "thirdparty", False),
    ("XMFWAVMusicClient", "小蜜蜂音乐网", "thirdparty", False),
    ("YinyuedaoMusicClient", "音乐岛", "thirdparty", False),
    ("YinyuekuMusicClient", "音乐库", "thirdparty", False),
]

CATALOG: list[dict[str, Any]] = []
for _key, _cn, _group, _default in _SOURCE_ROWS:
    CATALOG.append(
        {
            "key": _key,
            "en": _key.removesuffix("MusicClient"),
            "cn": _cn,
            "group": _group,
            "group_label": GROUP_LABELS[_group],
            "default": _default,
            "priority": PRIORITY_RANK.get(_key, 99),
            "priority_label": f"P{ PRIORITY_RANK[_key] + 1}" if _key in PRIORITY_RANK else "",
            "auth_note": config.AUTH_SOURCES.get(_key, ""),
        }
    )

SOURCE_MAP: dict[str, dict[str, Any]] = {s["key"]: s for s in CATALOG}
DEFAULT_SOURCES: list[str] = [s["key"] for s in CATALOG if s["default"]]
ALL_SOURCE_KEYS: list[str] = [s["key"] for s in CATALOG]

_logger = LoggerHandle()
_client_lock = threading.Lock()
_client_cache: dict[str, Any] = {}

# Sources contributed by mods at runtime. Key -> descriptor.
_MOD_SOURCES: dict[str, dict[str, Any]] = {}
_MOD_SOURCE_LOCK = threading.RLock()
_MOD_KEY_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]{2,60}$")


def register_mod_source(
    mod_id: str,
    key: str,
    label: str,
    search: Callable[..., Any],
    *,
    description: str = "",
    group: str = "mods",
    priority: int = 99,
    default_enabled: bool = False,
) -> dict[str, Any]:
    """Register a custom source contributed by a mod."""
    key = str(key).strip()
    if not _MOD_KEY_RE.match(key):
        raise ValueError("source key 必须是 3–61 位字母/数字/下划线，且以字母开头")
    if not callable(search):
        raise ValueError("search 必须是可调用对象")
    with _MOD_SOURCE_LOCK:
        if key in SOURCE_MAP:
            raise ValueError(f"音源 {key} 已存在")
        descriptor = {
            "key": key,
            "en": key,
            "cn": str(label or key),
            "group": group if group in GROUP_LABELS else "mods",
            "group_label": GROUP_LABELS.get(group if group in GROUP_LABELS else "mods", "Mod 音源"),
            "default": bool(default_enabled),
            "priority": int(priority),
            "priority_label": "",
            "auth_note": "",
            "description": str(description or ""),
            "mod_id": str(mod_id),
            "search": search,
        }
        _MOD_SOURCES[key] = descriptor
        SOURCE_MAP[key] = descriptor
        if default_enabled and key not in DEFAULT_SOURCES:
            DEFAULT_SOURCES.append(key)
        return descriptor


def unregister_mod_source(key: str) -> None:
    with _MOD_SOURCE_LOCK:
        _MOD_SOURCES.pop(key, None)
        SOURCE_MAP.pop(key, None)
        while key in DEFAULT_SOURCES:
            DEFAULT_SOURCES.remove(key)


def unregister_mod_sources(mod_id: str) -> None:
    with _MOD_SOURCE_LOCK:
        keys = [key for key, descriptor in _MOD_SOURCES.items() if descriptor.get("mod_id") == mod_id]
    for key in keys:
        unregister_mod_source(key)


def is_mod_source(key: str) -> bool:
    with _MOD_SOURCE_LOCK:
        return key in _MOD_SOURCES


def mod_source(key: str) -> dict[str, Any] | None:
    with _MOD_SOURCE_LOCK:
        return _MOD_SOURCES.get(key)


def catalog() -> list[dict[str, Any]]:
    with _MOD_SOURCE_LOCK:
        dynamic = [
            {k: v for k, v in descriptor.items() if k != "search"}
            for descriptor in _MOD_SOURCES.values()
        ]
    return CATALOG + dynamic


def label_for(source: str) -> str:
    return SOURCE_MAP.get(source, {}).get("cn", source)


def rank_for(source: str) -> int:
    return PRIORITY_RANK.get(source, 99)


def sanitize_sources(sources: list[str] | None) -> list[str]:
    if not sources:
        return list(DEFAULT_SOURCES)
    seen: list[str] = []
    for src in sources:
        if src in SOURCE_MAP and src not in seen:
            seen.append(src)
    return seen or list(DEFAULT_SOURCES)


def build_client(source: str, search_size: int = 5):
    """Build (and cache) a musicdl client for one source.

    The cache lookup is locked, but construction deliberately happens outside
    the lock: otherwise searching 39 sources would serialize 39 client builds
    and delay every fast source by tens of seconds.
    """
    cached = None
    with _client_lock:
        cached = _client_cache.get(source)
    if cached is not None:
        cached.search_size_per_source = int(search_size)
        cached.search_size_per_page = min(int(search_size), 10)
        return cached

    cfg = {
        "search_size_per_source": int(search_size),
        "search_size_per_page": min(int(search_size), 10),
        "strict_limit_search_size_per_page": True,
        "auto_set_proxies": False,
        "random_update_ua": False,
        "max_retries": 2,
        "maintain_session": False,
        "logger_handle": _logger,
        "disable_print": True,
        "work_dir": str(config.WORK_DIR / "outputs"),
        "type": source,
    }
    if source == "GDStudioMusicClient":
        cfg["search_size_per_source"] = min(int(search_size), 3)
    client = MusicClientBuilder().build(module_cfg=cfg)
    with _client_lock:
        existing = _client_cache.get(source)
        if existing is None:
            _client_cache[source] = client
        else:
            client = existing
    return client


def clear_client_cache() -> None:
    with _client_lock:
        _client_cache.clear()


def warmup() -> None:
    """Build clients in the background so the first search is fast."""
    priority = ["AppleMusicClient", "NeteaseMusicClient", "KugouMusicClient", "QQMusicClient"]
    fast = [
        "BodianMusicClient",
        "MiguMusicClient",
        "KuwoMusicClient",
        "BilibiliMusicClient",
        "FiveSingMusicClient",
        "StreetVoiceMusicClient",
        "JBSouMusicClient",
        "QingtingMusicClient",
        "LizhiMusicClient",
        "XimalayaMusicClient",
    ]
    order = priority + fast + [k for k in DEFAULT_SOURCES if k not in priority + fast]
    for source in order:
        try:
            build_client(source, 5)
        except Exception:
            continue
        time.sleep(0.02)
