# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
# Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

"""Streaming multi-source search engine.

Drives musicdl's internal ``_search`` per URL and watches the result lists it
appends to. Every parsed track is pushed as soon as it appears, while each
source runs in its own thread with a watchdog deadline so a stuck site can
never block the UI.
"""
from __future__ import annotations

import inspect
import queue
import threading
import time
import traceback
import uuid
from typing import Any

from . import config, mods as mods_system, sources, store

# A few upstream sites are structurally slower than the rest.
SOURCE_TIMEOUT_BONUS = {
    "AppleMusicClient": 30,
    "NeteaseMusicClient": 15,
    "KugouMusicClient": 12,
    "GDStudioMusicClient": 35,
    "XimalayaMusicClient": 15,
    "ITunesMusicClient": 15,
    "LizhiMusicClient": 10,
    "QingtingMusicClient": 10,
    "LRTSMusicClient": 10,
    "SoundCloudMusicClient": 15,
    "YouTubeMusicClient": 20,
}

# Start these immediately; the long tail of international/dead sources is
# staggered a little so they cannot drown out the fast Chinese platforms.
FAST_SOURCES = {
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
}


class StubTask:
    __slots__ = ("description", "total", "completed")

    def __init__(self, description: str = "", total: Any = None, completed: int = 0):
        self.description = description
        self.total = total
        self.completed = completed


class StubProgress:
    """Minimal stand-in for rich.progress.Progress used by musicdl clients."""

    def __init__(self) -> None:
        self.tasks: dict[int, StubTask] = {}
        self._next = 0
        self._lock = threading.Lock()

    def add_task(self, description: str = "", total: Any = None, completed: int = 0, **_: Any) -> int:
        with self._lock:
            tid = self._next
            self._next += 1
            self.tasks[tid] = StubTask(description, total, completed)
            return tid

    def update(self, tid: int, **kwargs: Any) -> None:
        task = self.tasks.get(tid)
        if not task:
            return
        for key, value in kwargs.items():
            if key == "advance" and isinstance(value, (int, float)):
                task.completed = (task.completed or 0) + int(value)
            elif hasattr(task, key):
                setattr(task, key, value)

    def advance(self, tid: int, advance: int = 1) -> None:
        task = self.tasks.get(tid)
        if task:
            task.completed = (task.completed or 0) + int(advance)


class SearchSession:
    def __init__(self, query: str, wanted: list[str], size: int, timeout: int):
        self.id = uuid.uuid4().hex[:12]
        self.query = query
        self.sources = wanted
        self.size = size
        self.timeout = timeout
        self.created_at = time.time()
        self.events: list[dict[str, Any]] = []
        self.lock = threading.RLock()
        self.done = threading.Event()
        self.cancelled = threading.Event()
        self.seq = 0
        self.arrival = 0
        self.source_seq: dict[str, int] = {}
        self.counts: dict[str, int] = {}
        self.statuses: dict[str, str] = {}
        self.threads: list[threading.Thread] = []
        self.total_emitted = 0
        self.last_event_at = time.time()

    # -- event log --------------------------------------------------------
    def emit(self, event: str, data: dict[str, Any]) -> None:
        with self.lock:
            self.seq += 1
            payload = {"seq": self.seq, "event": event, "data": data, "at": time.time()}
            self.events.append(payload)
            self.last_event_at = time.time()
            if len(self.events) > 6000:
                del self.events[:1500]

    def snapshot(self, start: int) -> tuple[list[dict[str, Any]], bool]:
        with self.lock:
            base = self.events[0]["seq"] - 1 if self.events else 0
            offset = max(0, start - base)
            return list(self.events[offset:]), self.done.is_set() and len(self.events) <= offset

    def is_finished(self) -> bool:
        return self.done.is_set()


class SearchManager:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sessions: dict[str, SearchSession] = {}

    def start(self, query: str, wanted: list[str], size: int, timeout: int) -> SearchSession:
        session = SearchSession(query, wanted, size, timeout)
        with self._lock:
            self._sessions[session.id] = session
            self._prune()
        coordinator = threading.Thread(target=self._run, args=(session,), name=f"search-{session.id}", daemon=True)
        session.threads.append(coordinator)
        coordinator.start()
        return session

    def get(self, sid: str) -> SearchSession | None:
        with self._lock:
            return self._sessions.get(sid)

    def cancel(self, sid: str) -> bool:
        session = self.get(sid)
        if not session:
            return False
        session.cancelled.set()
        return True

    def _prune(self) -> None:
        now = time.time()
        stale = [
            sid
            for sid, s in self._sessions.items()
            if (s.is_finished() and now - s.created_at > 900) or now - s.created_at > 3600
        ]
        for sid in stale[: max(0, len(self._sessions) - 30)]:
            self._sessions.pop(sid, None)

    # -- coordinator ------------------------------------------------------
    def _run(self, session: SearchSession) -> None:
        started = time.time()
        session.emit(
            "meta",
            {
                "search_id": session.id,
                "query": session.query,
                "sources": [
                    {
                        "key": key,
                        "label": sources.label_for(key),
                        "group": sources.SOURCE_MAP.get(key, {}).get("group", ""),
                        "priority": sources.rank_for(key),
                        "timeout": self._timeout_for(key, session.timeout),
                    }
                    for key in session.sources
                ],
                "timeout": session.timeout,
                "size": session.size,
            },
        )
        mods_system.manager.fire(
            "search:start",
            {
                "search_id": session.id,
                "query": session.query,
                "sources": list(session.sources),
                "size": session.size,
                "timeout": session.timeout,
            },
        )
        workers: list[threading.Thread] = []
        ordered = sorted(
            session.sources,
            key=lambda key: (
                0 if sources.rank_for(key) < 99 else 1,
                sources.rank_for(key),
                0 if key in FAST_SOURCES else 1,
                sources.ALL_SOURCE_KEYS.index(key) if key in sources.ALL_SOURCE_KEYS else 99,
            ),
        )
        for index, key in enumerate(ordered):
            if index >= 12:
                time.sleep(0.05)
            worker = threading.Thread(target=self._run_source, args=(session, key), name=f"src-{key}", daemon=True)
            workers.append(worker)
            worker.start()
        deadline = started + max(self._timeout_for(k, session.timeout) for k in session.sources) + 15
        for worker in workers:
            remaining = max(0.0, deadline - time.time())
            worker.join(remaining)
        if any(w.is_alive() for w in workers):
            session.emit("notice", {"message": "部分音源仍未返回，已停止等待"})
        session.emit(
            "done",
            {
                "total": session.total_emitted,
                "elapsed": round(time.time() - started, 2),
                "counts": dict(session.counts),
                "statuses": dict(session.statuses),
                "cancelled": session.cancelled.is_set(),
            },
        )
        session.done.set()
        mods_system.manager.fire(
            "search:done",
            {
                "search_id": session.id,
                "query": session.query,
                "total": session.total_emitted,
                "elapsed": round(time.time() - started, 2),
                "counts": dict(session.counts),
                "cancelled": session.cancelled.is_set(),
            },
        )

    @staticmethod
    def _timeout_for(source: str, base: int) -> float:
        return float(base + SOURCE_TIMEOUT_BONUS.get(source, 0))

    # -- one source -------------------------------------------------------
    def _run_source(self, session: SearchSession, source: str) -> None:
        started = time.time()
        timeout = self._timeout_for(source, session.timeout)
        session.statuses[source] = "running"
        session.emit("source", {"source": source, "state": "running", "label": sources.label_for(source)})
        errors: list[str] = []

        if session.cancelled.is_set():
            session.statuses[source] = "cancelled"
            session.emit("source", {"source": source, "state": "cancelled", "label": sources.label_for(source), "count": 0})
            return

        if sources.is_mod_source(source):
            self._run_mod_source(session, source, started, timeout)
            return

        try:
            client = sources.build_client(source, session.size)
            request_overrides: dict[str, Any] = {}
            urls = client._constructsearchurls(
                keyword=session.query, rule={}, request_overrides=request_overrides
            )
            if not isinstance(urls, (list, tuple)):
                urls = [urls]
        except Exception as err:
            message = _short_error(err)
            session.statuses[source] = "error"
            session.emit(
                "source",
                {
                    "source": source,
                    "state": "error",
                    "label": sources.label_for(source),
                    "count": 0,
                    "elapsed": round(time.time() - started, 2),
                    "message": message,
                },
            )
            return

        slots: list[list[Any]] = [[] for _ in urls]
        workers: list[threading.Thread] = []
        progress = StubProgress()
        for index, url in enumerate(urls):
            worker = threading.Thread(
                target=self._slot_search,
                args=(client, session, url, slots[index], progress, errors),
                name=f"{source}-{index}",
                daemon=True,
            )
            workers.append(worker)
            worker.start()

        deadline = started + timeout
        seen: set[str] = set()
        drained: list[int] = [0] * len(slots)
        while time.time() < deadline:
            self._drain(session, source, slots, drained, seen)
            if session.cancelled.is_set():
                break
            if not any(w.is_alive() for w in workers):
                break
            time.sleep(0.1)

        self._drain(session, source, slots, drained, seen)
        elapsed = round(time.time() - started, 2)
        count = session.counts.get(source, 0)
        timed_out = any(w.is_alive() for w in workers)

        if session.cancelled.is_set():
            state = "cancelled"
        elif count > 0:
            state = "ok"
        elif timed_out:
            state = "timeout"
        elif errors:
            state = "error"
        else:
            state = "empty"
        session.statuses[source] = state
        event: dict[str, Any] = {
            "source": source,
            "state": state,
            "label": sources.label_for(source),
            "count": count,
            "elapsed": elapsed,
            "timed_out": bool(timed_out and count >= 0),
        }
        if state in {"error", "timeout"} and errors:
            event["message"] = _short_error(errors[-1])
        elif state == "timeout":
            event["message"] = f"超过 {int(timeout)} 秒未返回完整结果"
        session.emit("source", event)
        mods_system.manager.fire("search:source", dict(event))

    def _slot_search(self, client: Any, session: SearchSession, url: Any, slot: list[Any], progress: StubProgress, errors: list[str]) -> None:
        try:
            kwargs: dict[str, Any] = {}
            params = inspect.signature(client._search).parameters
            if "keyword" in params:
                kwargs["keyword"] = session.query
            if "search_url" in params:
                kwargs["search_url"] = url
            if "request_overrides" in params:
                kwargs["request_overrides"] = {}
            if "song_infos" in params:
                kwargs["song_infos"] = slot
            if "progress" in params:
                kwargs["progress"] = progress
            client._search(**kwargs)
        except Exception as err:
            errors.append(_short_error(err))

    def _drain(self, session: SearchSession, source: str, slots: list[list[Any]], drained: list[int], seen: set[str]) -> None:
        for index, slot in enumerate(slots):
            cursor = drained[index]
            while cursor < len(slot):
                song = slot[cursor]
                cursor += 1
                self._emit_song(session, source, song, seen)
            drained[index] = cursor

    def _emit_song(self, session: SearchSession, source: str, song: Any, seen: set[str]) -> bool:
        try:
            if not store._playable(song):
                return False
            dto = store.song_to_dto(song)
            dedupe = f"{source}:{dto.get('identifier') or dto['title'] + dto['singers'] + str(dto['duration_s'])}"
            if dedupe in seen:
                return False
            seen.add(dedupe)
            session.arrival += 1
            if source not in session.source_seq:
                session.source_seq[source] = len(session.source_seq) + 1
            dto["arrived_at"] = round(time.time() - session.created_at, 3)
            dto["arrival"] = session.arrival
            dto["source_seq"] = session.source_seq[source]
            dto["seek"] = f"{dto['source']}:{dto.get('identifier', '')}"
            store.register_song(song)
            session.counts[source] = session.counts.get(source, 0) + 1
            session.total_emitted += 1
            session.emit("song", {"song": dto})
            mods_system.manager.fire("search:song", {"search_id": session.id, "query": session.query, "source": source, "song": dto})
            return True
        except Exception:
            return False

    # -- mod-contributed sources -----------------------------------------
    def _run_mod_source(self, session: SearchSession, source: str, started: float, timeout: float) -> None:
        spec = sources.mod_source(source)
        if spec is None:
            session.statuses[source] = "error"
            session.emit("source", {"source": source, "state": "error", "label": source, "count": 0, "message": "Mod 音源已卸载"})
            return

        results: queue.Queue = queue.Queue()
        errors: list[str] = []

        def worker() -> None:
            try:
                produced = spec["search"](session.query, size=session.size, timeout=timeout)
                if produced is None:
                    produced = []
                if isinstance(produced, dict):
                    produced = [produced]
                for item in produced:
                    if session.cancelled.is_set():
                        break
                    results.put(("item", item))
                results.put(("done", None))
            except Exception as err:
                errors.append(_short_error(err))
                results.put(("error", _short_error(err)))

        thread = threading.Thread(target=worker, name=f"modsrc-{source}", daemon=True)
        thread.start()
        deadline = started + timeout
        seen: set[str] = set()
        finished = False

        while time.time() < deadline:
            try:
                while True:
                    kind, payload = results.get_nowait()
                    if kind == "item":
                        song = self._coerce_custom_song(source, payload)
                        if song is not None:
                            self._emit_song(session, source, song, seen)
                    elif kind == "error":
                        finished = True
                    elif kind == "done":
                        finished = True
                        break
            except queue.Empty:
                pass
            if session.cancelled.is_set() or finished:
                break
            time.sleep(0.05)

        try:
            while True:
                kind, payload = results.get_nowait()
                if kind == "item":
                    song = self._coerce_custom_song(source, payload)
                    if song is not None:
                        self._emit_song(session, source, song, seen)
                elif kind in {"done", "error"}:
                    finished = True
        except queue.Empty:
            pass

        elapsed = round(time.time() - started, 2)
        count = session.counts.get(source, 0)
        timed_out = thread.is_alive() and not finished
        if session.cancelled.is_set():
            state = "cancelled"
        elif count > 0:
            state = "ok"
        elif timed_out:
            state = "timeout"
        elif errors:
            state = "error"
        else:
            state = "empty"
        session.statuses[source] = state
        event: dict[str, Any] = {
            "source": source,
            "state": state,
            "label": sources.label_for(source),
            "count": count,
            "elapsed": elapsed,
            "timed_out": bool(timed_out),
        }
        if state in {"error", "timeout"}:
            event["message"] = errors[-1] if errors else f"超过 {int(timeout)} 秒未返回结果"
        session.emit("source", event)
        mods_system.manager.fire("search:source", dict(event))

    @staticmethod
    def _coerce_custom_song(source: str, item: Any) -> Any:
        from musicdl.modules.utils import SongInfo, SongInfoUtils

        if isinstance(item, SongInfo):
            item.source = source
            return item if item.with_valid_download_url else None
        if not isinstance(item, dict):
            return None
        url = item.get("download_url") or item.get("url")
        if not isinstance(url, str) or not url.startswith("http"):
            return None
        ext = str(item.get("ext") or "").lower().lstrip(".")
        if not ext:
            from urllib.parse import urlparse

            suffix = urlparse(url).path.rsplit(".", 1)[-1].lower()
            ext = suffix if suffix in {"mp3", "m4a", "flac", "aac", "ogg", "opus", "wav"} else "mp3"
        protocol = str(item.get("protocol") or ("HLS" if ext == "m3u8" or ".m3u8" in url else "HTTP")).upper()
        duration_s = int(item.get("duration_s") or 0)
        file_size_bytes = int(item.get("file_size_bytes") or 0)
        song = SongInfo(
            raw_data={"mod_source": source, "item": item},
            source=source,
            root_source=item.get("root_source") or source,
            song_name=item.get("title") or item.get("song_name") or item.get("name") or "未知歌曲",
            singers=item.get("singers") or item.get("artist") or item.get("singer") or "",
            album=item.get("album") or "",
            ext=ext,
            file_size_bytes=file_size_bytes or None,
            file_size=(SongInfoUtils.byte2mb(file_size_bytes) if file_size_bytes else "NULL"),
            duration_s=duration_s,
            duration=item.get("duration") or (SongInfoUtils.seconds2hms(duration_s) if duration_s else "-:-:-"),
            lyric=item.get("lyric") or None,
            cover_url=item.get("cover_url") or item.get("cover") or None,
            download_url=url,
            download_url_status={"ok": True},
            default_download_headers=dict(item.get("headers") or {}),
            default_download_cookies=dict(item.get("cookies") or {}),
            protocol=protocol,
            identifier=str(item.get("identifier") or uuid.uuid4().hex[:12]),
        )
        return song if song.with_valid_download_url else None


def _short_error(err: BaseException, limit: int = 160) -> str:
    text = str(err).replace("\n", " ").strip() or err.__class__.__name__
    if len(text) > limit:
        text = text[: limit - 1] + "…"
    return f"{err.__class__.__name__}: {text}" if not text.startswith(err.__class__.__name__) else text


manager = SearchManager()


# ---------------------------------------------------------------------------
# Targeted re-resolution for favorites / history (links expire)
# ---------------------------------------------------------------------------


def resolve_song(dto: dict[str, Any], timeout: int | None = None) -> dict[str, Any] | None:
    """Search a single source again and return a fresh DTO for a saved track."""
    source = dto.get("source") or ""
    if source not in sources.SOURCE_MAP:
        return None
    existing = store.get_dto(dto.get("id", ""))
    if existing and store.get_song(dto.get("id", "")):
        return existing
    title = dto.get("title") or ""
    singers = (dto.get("singers") or "").split(",")[0].strip()
    query = f"{title} {singers}".strip()
    if not query:
        return None
    size = max(3, int(config.DEFAULT_SETTINGS["search_size"]))
    session = manager.start(query, [source], size, int(timeout or config.DEFAULT_SETTINGS["resolve_timeout"]))
    deadline = time.time() + float(timeout or config.DEFAULT_SETTINGS["resolve_timeout"]) + 8
    candidates: list[dict[str, Any]] = []
    seen_seq = 0
    while time.time() < deadline:
        events, finished = session.snapshot(seen_seq)
        for item in events:
            seen_seq = max(seen_seq, item["seq"])
            if item["event"] == "song":
                candidates.append(item["data"]["song"])
        if finished:
            break
        time.sleep(0.1)
    manager.cancel(session.id)
    if not candidates:
        return None
    return _best_match(dto, candidates)


def _normalize(text: str) -> str:
    import re

    text = (text or "").lower()
    text = re.sub(r"[\s\-_/\\()（）\[\]【】·,，.。!！?？'\"“”‘’]+", "", text)
    return text


def _best_match(target: dict[str, Any], candidates: list[dict[str, Any]]) -> dict[str, Any]:
    target_title = _normalize(target.get("title", ""))
    target_singers = _normalize((target.get("singers") or "").split(",")[0])
    target_duration = int(target.get("duration_s") or 0)
    best, best_score = None, -1
    for cand in candidates:
        score = 0
        if target.get("identifier") and cand.get("identifier") == target.get("identifier"):
            score += 100
        cand_title = _normalize(cand.get("title", ""))
        if cand_title == target_title:
            score += 50
        elif target_title and (target_title in cand_title or cand_title in target_title):
            score += 20
        cand_singers = _normalize((cand.get("singers") or "").split(",")[0])
        if cand_singers and cand_singers == target_singers:
            score += 25
        elif cand_singers and (cand_singers in target_singers or target_singers in cand_singers):
            score += 10
        if target_duration and cand.get("duration_s"):
            if abs(int(cand["duration_s"]) - target_duration) <= 4:
                score += 15
        if (cand.get("ext") or "") in config.LOSSLESS_EXTS:
            score += 3
        if score > best_score:
            best, best_score = cand, score
    return best if best_score >= 45 else None
