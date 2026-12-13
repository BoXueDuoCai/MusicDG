# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
# Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

"""Song registry, SQLite library (favorites / playlists / history) and settings."""
from __future__ import annotations

import hashlib
import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any
from urllib.parse import quote

from . import config, mods as mods_system, sources

# ---------------------------------------------------------------------------
# Song registry (in-memory, volatile download URLs)
# ---------------------------------------------------------------------------

_store: dict[str, dict[str, Any]] = {}
_store_lock = threading.Lock()
_STORE_TTL = 6 * 3600
_STORE_MAX = 4000


def make_song_id(source: str, identifier: Any, title: str, singers: str) -> str:
    raw = f"{source}|{identifier}|{title}|{singers}".encode("utf-8", "ignore")
    return hashlib.md5(raw).hexdigest()[:16]


def _quality_label(song: Any) -> str:
    ext = (song.ext or "").lower().lstrip(".")
    if ext in config.LOSSLESS_EXTS:
        if ext == "flac" and (song.samplerate or 0) > 48000:
            return "Hi-Res"
        return "SQ"
    if ext in {"m4a", "aac", "m4b"}:
        return "AAC"
    if ext in {"ogg", "opus"}:
        return "OGG"
    duration = song.duration_s or 0
    rate = 0
    if song.file_size_bytes and duration:
        rate = int(song.file_size_bytes * 8 / duration / 1000)
    elif song.bitrate:
        rate = int(song.bitrate)
    if rate >= 280:
        return "320K"
    if rate >= 170:
        return "192K"
    if rate:
        return "128K"
    return (ext or "AUDIO").upper()


def _cover_proxy(url: str | None) -> str:
    if not url or not isinstance(url, str) or not url.startswith("http"):
        return ""
    return "/api/image?u=" + quote(url, safe="")


def song_to_dto(song: Any, sid: str | None = None, **extra: Any) -> dict[str, Any]:
    src = song.source or ""
    identifier = getattr(song, "identifier", None)
    title = (song.song_name or "").strip() or "未知歌曲"
    singers = (song.singers or "").strip() or "未知歌手"
    sid = sid or make_song_id(src, identifier, title, singers)
    duration_s = int(song.duration_s or 0)
    episodes = getattr(song, "episodes", None) or []
    if not duration_s and duration_s == 0 and song.duration:
        parts = str(song.duration).split(":")
        try:
            nums = [int(p) for p in parts]
            duration_s = nums[0] * 3600 + nums[1] * 60 + nums[2] if len(nums) == 3 else 0
        except Exception:
            duration_s = 0
    dto = {
        "id": sid,
        "source": src,
        "source_label": sources.label_for(src),
        "title": title,
        "singers": singers,
        "album": (song.album or "").strip() if isinstance(song.album, str) else "",
        "ext": (song.ext or "").lower().lstrip("."),
        "file_size": song.file_size if isinstance(song.file_size, str) else "",
        "file_size_bytes": int(song.file_size_bytes or 0),
        "duration": song.duration if isinstance(song.duration, str) else "-:-:-",
        "duration_s": duration_s,
        "bitrate": int(song.bitrate or 0),
        "cover": _cover_proxy(getattr(song, "cover_url", None)),
        "raw_cover": getattr(song, "cover_url", None) if isinstance(getattr(song, "cover_url", None), str) else "",
        "lyric": bool(song.lyric and str(song.lyric).strip() and str(song.lyric) not in {"NULL", "null", "None"}),
        "protocol": (song.protocol or "HTTP").upper(),
        "episode_count": len(episodes),
        "quality": _quality_label(song),
        "rank": sources.rank_for(src),
        # Without a media-user-token Apple Music only serves ~30s previews.
        "preview": src == "AppleMusicClient",
        "identifier": str(identifier) if identifier is not None else "",
        "playable": _playable(song),
    }
    dto.update(extra)
    return dto


def _playable(song: Any) -> bool:
    try:
        if getattr(song, "episodes", None):
            return any(getattr(eps, "with_valid_download_url", False) for eps in song.episodes)
        return bool(song.with_valid_download_url)
    except Exception:
        return False


def register_song(song: Any) -> dict[str, Any]:
    dto = song_to_dto(song)
    now = time.time()
    with _store_lock:
        _store[dto["id"]] = {"song": song, "created": now, "dto": dto}
        if len(_store) > _STORE_MAX:
            stale = sorted(_store.items(), key=lambda kv: kv[1]["created"])[: len(_store) - _STORE_MAX]
            for key, _ in stale:
                _store.pop(key, None)
    return dto


def remember_dto(dto: dict[str, Any]) -> None:
    """Keep a DTO around for favorites/history even without the live SongInfo."""
    if not dto.get("id"):
        return
    with _store_lock:
        entry = _store.get(dto["id"])
        if entry:
            entry["dto"] = dto
            return
        _store[dto["id"]] = {"song": None, "created": time.time(), "dto": dto}


def get_entry(sid: str) -> dict[str, Any] | None:
    with _store_lock:
        entry = _store.get(sid)
        if not entry:
            return None
        if entry["song"] is None and time.time() - entry["created"] > _STORE_TTL:
            _store.pop(sid, None)
            return None
        return entry


def get_song(sid: str) -> Any | None:
    entry = get_entry(sid)
    return entry["song"] if entry else None


def get_dto(sid: str) -> dict[str, Any] | None:
    entry = get_entry(sid)
    return entry["dto"] if entry else None


def iter_songs() -> list[dict[str, Any]]:
    with _store_lock:
        return [entry["dto"] for entry in _store.values() if entry.get("dto")]


def cleanup_store() -> None:
    cutoff = time.time() - _STORE_TTL
    with _store_lock:
        for key in [k for k, v in _store.items() if v["created"] < cutoff and v["song"] is None]:
            _store.pop(key, None)


# ---------------------------------------------------------------------------
# SQLite library
# ---------------------------------------------------------------------------

DB_PATH = config.DATA_DIR / "musicdg.db"


class Library:
    def __init__(self, path: Path = DB_PATH):
        self.path = path
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.execute("PRAGMA synchronous=NORMAL")
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock, self._conn:
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS favorites (
                    song_id TEXT PRIMARY KEY, payload TEXT NOT NULL, created_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS playlists (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at REAL NOT NULL, updated_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS playlist_items (
                    playlist_id TEXT NOT NULL, song_id TEXT NOT NULL, payload TEXT NOT NULL,
                    position INTEGER NOT NULL, added_at REAL NOT NULL,
                    PRIMARY KEY (playlist_id, song_id)
                );
                CREATE TABLE IF NOT EXISTS history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, song_id TEXT NOT NULL,
                    payload TEXT NOT NULL, played_at REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS downloads (
                    id TEXT PRIMARY KEY, payload TEXT NOT NULL, created_at REAL NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_history_played ON history(played_at DESC);
                """
            )

    # -- settings ---------------------------------------------------------
    def settings(self) -> dict[str, Any]:
        data = dict(config.DEFAULT_SETTINGS)
        with self._lock:
            for row in self._conn.execute("SELECT key, value FROM settings"):
                try:
                    data[row["key"]] = json.loads(row["value"])
                except Exception:
                    pass
        if not isinstance(data.get("recent_keywords"), list):
            data["recent_keywords"] = []
        return data

    def update_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        allowed = set(config.DEFAULT_SETTINGS.keys())
        with self._lock, self._conn:
            for key, value in patch.items():
                if key not in allowed:
                    continue
                self._conn.execute(
                    "INSERT INTO settings(key, value) VALUES(?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                    (key, json.dumps(value, ensure_ascii=False)),
                )
        settings = self.settings()
        mods_system.manager.fire("settings:update", {"patch": patch, "settings": settings})
        return settings

    def add_keyword(self, keyword: str, limit: int = 12) -> list[str]:
        keyword = keyword.strip()
        if not keyword:
            return self.settings().get("recent_keywords", [])
        current = [k for k in self.settings().get("recent_keywords", []) if k != keyword]
        current.insert(0, keyword)
        current = current[:limit]
        self.update_settings({"recent_keywords": current})
        return current

    # -- favorites --------------------------------------------------------
    def favorites(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT payload, created_at FROM favorites ORDER BY created_at DESC").fetchall()
        return [self._payload(row["payload"], row["created_at"]) for row in rows]

    def is_favorite(self, song_id: str) -> bool:
        with self._lock:
            row = self._conn.execute("SELECT 1 FROM favorites WHERE song_id=?", (song_id,)).fetchone()
        return bool(row)

    def add_favorite(self, dto: dict[str, Any]) -> bool:
        with self._lock, self._conn:
            self._conn.execute(
                "INSERT OR REPLACE INTO favorites(song_id, payload, created_at) VALUES(?, ?, ?)",
                (dto["id"], json.dumps(dto, ensure_ascii=False), time.time()),
            )
        mods_system.manager.fire("favorite:add", {"song": dto})
        return True

    def remove_favorite(self, song_id: str) -> bool:
        with self._lock, self._conn:
            cur = self._conn.execute("DELETE FROM favorites WHERE song_id=?", (song_id,))
        removed = cur.rowcount > 0
        if removed:
            mods_system.manager.fire("favorite:remove", {"song_id": song_id})
        return removed

    # -- playlists --------------------------------------------------------
    def playlists(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM playlists ORDER BY created_at ASC").fetchall()
            counts = {
                r["playlist_id"]: r["n"]
                for r in self._conn.execute("SELECT playlist_id, COUNT(*) AS n FROM playlist_items GROUP BY playlist_id")
            }
        return [
            {
                "id": r["id"],
                "name": r["name"],
                "count": counts.get(r["id"], 0),
                "created_at": r["created_at"],
                "updated_at": r["updated_at"],
            }
            for r in rows
        ]

    def create_playlist(self, name: str) -> dict[str, Any]:
        pid = hashlib.md5(f"{name}{time.time()}".encode()).hexdigest()[:12]
        now = time.time()
        with self._lock, self._conn:
            self._conn.execute(
                "INSERT INTO playlists(id, name, created_at, updated_at) VALUES(?, ?, ?, ?)",
                (pid, name.strip() or "新建歌单", now, now),
            )
        return {"id": pid, "name": name.strip() or "新建歌单", "count": 0, "created_at": now, "updated_at": now}

    def rename_playlist(self, pid: str, name: str) -> bool:
        with self._lock, self._conn:
            cur = self._conn.execute(
                "UPDATE playlists SET name=?, updated_at=? WHERE id=?",
                (name.strip() or "未命名歌单", time.time(), pid),
            )
        return cur.rowcount > 0

    def delete_playlist(self, pid: str) -> bool:
        with self._lock, self._conn:
            self._conn.execute("DELETE FROM playlist_items WHERE playlist_id=?", (pid,))
            cur = self._conn.execute("DELETE FROM playlists WHERE id=?", (pid,))
        return cur.rowcount > 0

    def playlist_items(self, pid: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT payload, added_at FROM playlist_items WHERE playlist_id=? ORDER BY position ASC, added_at ASC",
                (pid,),
            ).fetchall()
        return [self._payload(row["payload"], row["added_at"]) for row in rows]

    def add_to_playlist(self, pid: str, dto: dict[str, Any]) -> bool:
        with self._lock, self._conn:
            row = self._conn.execute(
                "SELECT COALESCE(MAX(position), 0) AS p FROM playlist_items WHERE playlist_id=?", (pid,)
            ).fetchone()
            position = int(row["p"]) + 1
            self._conn.execute(
                "INSERT OR REPLACE INTO playlist_items(playlist_id, song_id, payload, position, added_at) "
                "VALUES(?, ?, ?, ?, ?)",
                (pid, dto["id"], json.dumps(dto, ensure_ascii=False), position, time.time()),
            )
            self._conn.execute("UPDATE playlists SET updated_at=? WHERE id=?", (time.time(), pid))
        mods_system.manager.fire("playlist:add", {"playlist_id": pid, "song": dto})
        return True

    def remove_from_playlist(self, pid: str, song_id: str) -> bool:
        with self._lock, self._conn:
            cur = self._conn.execute(
                "DELETE FROM playlist_items WHERE playlist_id=? AND song_id=?", (pid, song_id)
            )
        return cur.rowcount > 0

    # -- history ----------------------------------------------------------
    def history(self, limit: int = 200) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT payload, played_at FROM history ORDER BY played_at DESC LIMIT ?", (limit,)
            ).fetchall()
        return [self._payload(row["payload"], row["played_at"]) for row in rows]

    def add_history(self, dto: dict[str, Any]) -> None:
        now = time.time()
        with self._lock, self._conn:
            self._conn.execute("DELETE FROM history WHERE song_id=?", (dto["id"],))
            self._conn.execute(
                "INSERT INTO history(song_id, payload, played_at) VALUES(?, ?, ?)",
                (dto["id"], json.dumps(dto, ensure_ascii=False), now),
            )
            self._conn.execute(
                "DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY played_at DESC LIMIT 500)"
            )
        mods_system.manager.fire("history:add", {"song": dto})

    def clear_history(self) -> None:
        with self._lock, self._conn:
            self._conn.execute("DELETE FROM history")

    # -- downloads persistence -------------------------------------------
    def save_downloads(self, tasks: list[dict[str, Any]]) -> None:
        with self._lock, self._conn:
            self._conn.execute("DELETE FROM downloads")
            for task in tasks:
                self._conn.execute(
                    "INSERT OR REPLACE INTO downloads(id, payload, created_at) VALUES(?, ?, ?)",
                    (task["id"], json.dumps(task, ensure_ascii=False), task.get("created_at", time.time())),
                )

    def load_downloads(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute("SELECT payload FROM downloads").fetchall()
        items = []
        for row in rows:
            try:
                items.append(json.loads(row["payload"]))
            except Exception:
                pass
        return items

    # -- helpers ----------------------------------------------------------
    @staticmethod
    def _payload(raw: str, ts: float) -> dict[str, Any]:
        try:
            data = json.loads(raw)
        except Exception:
            data = {}
        data = dict(data)
        data["_ts"] = ts
        return data


library = Library()
