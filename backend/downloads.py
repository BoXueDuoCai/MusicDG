# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
# Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

"""Background download manager with resumable chunked transfers and live speed."""
from __future__ import annotations

import os
import re
import shutil
import threading
import time
import uuid
from pathlib import Path
from typing import Any

import requests

from . import audio, config, mods as mods_system, store

_CHUNK = 256 * 1024


class DownloadManager:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._tasks: dict[str, dict[str, Any]] = {}
        self._threads: dict[str, threading.Thread] = {}
        self._cancel: dict[str, threading.Event] = {}
        self._sem: threading.Semaphore | None = None
        self._sem_size = 0
        self._load()

    # -- persistence ------------------------------------------------------
    def _load(self) -> None:
        for task in store.library.load_downloads():
            if task.get("status") in {"downloading", "waiting", "queued"}:
                task["status"] = "interrupted"
                task["speed"] = 0
            task.setdefault("speed", 0)
            self._tasks[task["id"]] = task

    def _persist(self) -> None:
        with self._lock:
            tasks = [dict(t) for t in self._tasks.values() if t.get("status") in {"completed", "error", "cancelled", "interrupted"}]
        try:
            store.library.save_downloads(tasks)
        except Exception:
            pass

    # -- semaphore --------------------------------------------------------
    def _semaphore(self) -> threading.Semaphore:
        size = max(1, int(store.library.settings().get("max_concurrent_downloads", 3)))
        with self._lock:
            if self._sem is None or size != self._sem_size:
                self._sem = threading.Semaphore(size)
                self._sem_size = size
            return self._sem

    # -- public API -------------------------------------------------------
    def list(self) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(t) for t in sorted(self._tasks.values(), key=lambda x: x["created_at"], reverse=True)]

    def get(self, task_id: str) -> dict[str, Any] | None:
        with self._lock:
            task = self._tasks.get(task_id)
            return dict(task) if task else None

    def create(self, song_id: str, dto: dict[str, Any] | None = None) -> dict[str, Any]:
        song = store.get_song(song_id)
        dto = dto or store.get_dto(song_id)
        if dto is None:
            raise ValueError("歌曲信息已失效，请重新搜索后再下载")
        if song is None:
            raise ValueError("音源直链已失效，请重新搜索后再下载")
        with self._lock:
            for task in self._tasks.values():
                if task["song_id"] == song_id and task["status"] in {"downloading", "waiting"}:
                    return dict(task)
            task_id = uuid.uuid4().hex[:12]
            task = {
                "id": task_id,
                "song_id": song_id,
                "title": dto.get("title", "未知歌曲"),
                "singers": dto.get("singers", ""),
                "album": dto.get("album", ""),
                "source": dto.get("source", ""),
                "source_label": dto.get("source_label", ""),
                "cover": dto.get("cover", ""),
                "ext": dto.get("ext", "mp3") or "mp3",
                "quality": dto.get("quality", ""),
                "status": "waiting",
                "total": int(dto.get("file_size_bytes") or 0),
                "downloaded": 0,
                "speed": 0,
                "eta": 0,
                "path": "",
                "error": "",
                "created_at": time.time(),
                "updated_at": time.time(),
                "finished_at": 0,
            }
            self._tasks[task_id] = task
            self._cancel[task_id] = threading.Event()
        thread = threading.Thread(target=self._worker, args=(task_id,), name=f"download-{task_id}", daemon=True)
        with self._lock:
            self._threads[task_id] = thread
        thread.start()
        mods_system.manager.fire("download:created", {"task": self.get(task_id) or task})
        return self.get(task_id) or task

    def cancel(self, task_id: str) -> bool:
        with self._lock:
            task = self._tasks.get(task_id)
            if not task:
                return False
            event = self._cancel.setdefault(task_id, threading.Event())
            event.set()
            if task["status"] in {"waiting", "queued"}:
                task["status"] = "cancelled"
                task["updated_at"] = time.time()
        self._persist()
        return True

    def remove(self, task_id: str) -> bool:
        self.cancel(task_id)
        with self._lock:
            task = self._tasks.pop(task_id, None)
            self._cancel.pop(task_id, None)
            self._threads.pop(task_id, None)
        self._persist()
        if task and task.get("path"):
            part = Path(task["path"] + ".part")
            if part.exists() and task.get("status") != "completed":
                try:
                    part.unlink(missing_ok=True)
                except Exception:
                    pass
        return task is not None

    def retry(self, task_id: str) -> dict[str, Any] | None:
        with self._lock:
            task = self._tasks.get(task_id)
            if not task:
                return None
            task.update({"status": "waiting", "downloaded": 0, "speed": 0, "eta": 0, "error": "", "updated_at": time.time()})
            self._cancel[task_id] = threading.Event()
        thread = threading.Thread(target=self._worker, args=(task_id,), name=f"download-{task_id}", daemon=True)
        with self._lock:
            self._threads[task_id] = thread
        thread.start()
        return self.get(task_id)

    # -- worker -----------------------------------------------------------
    def _worker(self, task_id: str) -> None:
        task = self.get(task_id)
        if not task:
            return
        cancel = self._cancel.setdefault(task_id, threading.Event())
        semaphore = self._semaphore()
        acquired = semaphore.acquire(timeout=1)
        if not acquired:
            self._update(task_id, status="waiting")
            acquired = semaphore.acquire(timeout=600)
            if not acquired:
                self._update(task_id, status="error", error="等待下载队列超时")
                return
            if cancel.is_set():
                semaphore.release()
                self._update(task_id, status="cancelled")
                return
        try:
            if cancel.is_set():
                self._update(task_id, status="cancelled")
                return
            song = store.get_song(task["song_id"])
            if song is None:
                raise RuntimeError("音源直链已失效，请重新搜索后再下载")
            self._update(task_id, status="downloading")
            if (song.protocol or "").upper() == "HLS":
                self._download_hls(task_id, song, cancel)
            else:
                self._download_http(task_id, song, cancel)
        except Exception as err:
            if cancel.is_set():
                self._update(task_id, status="cancelled", speed=0)
            else:
                self._update(task_id, status="error", error=str(err)[:300], speed=0)
            mods_system.manager.fire(
                "download:error",
                {"task": self.get(task_id), "error": str(err)},
            )
        finally:
            try:
                semaphore.release()
            except Exception:
                pass
            self._persist()

    def _download_http(self, task_id: str, song: Any, cancel: threading.Event) -> None:
        task = self.get(task_id)
        if not task:
            return
        settings = store.library.settings()
        target = self._target_path(task, Path(settings["download_dir"]))
        target.parent.mkdir(parents=True, exist_ok=True)
        part = target.with_suffix(target.suffix + ".part")

        last_error = ""
        for attempt in range(4):
            if cancel.is_set():
                raise _Cancelled()
            resume_from = part.stat().st_size if part.exists() else 0
            try:
                response = audio.open_upstream(
                    song, range_header=f"bytes={resume_from}-" if resume_from else None
                )
            except Exception as err:
                last_error = f"连接失败：{err}"
                time.sleep(0.6 * (attempt + 1))
                continue

            total = 0
            downloaded = 0
            try:
                if response.status_code >= 400:
                    raise RuntimeError(f"服务器返回 {response.status_code}，音源可能已过期")

                upstream_length = int(response.headers.get("Content-Length") or 0)
                content_range = response.headers.get("Content-Range") or ""
                if resume_from and response.status_code != 206:
                    resume_from = 0
                if response.status_code == 206 and "/" in content_range:
                    try:
                        total = int(content_range.rsplit("/", 1)[-1])
                    except Exception:
                        total = resume_from + upstream_length
                else:
                    total = upstream_length
                if response.status_code == 206 and not total:
                    total = resume_from + upstream_length

                self._update(task_id, total=total or task.get("total", 0), downloaded=resume_from)

                mode = "ab" if resume_from else "wb"
                downloaded = resume_from
                speed_window_start = time.time()
                speed_window_bytes = downloaded
                last_report = 0.0
                try:
                    with open(part, mode) as handle:
                        for chunk in audio.iter_response_bytes(response, _CHUNK):
                            if cancel.is_set():
                                raise _Cancelled()
                            if not chunk:
                                continue
                            handle.write(chunk)
                            downloaded += len(chunk)
                            now = time.time()
                            if now - last_report >= 0.35:
                                elapsed = max(0.001, now - speed_window_start)
                                speed = max(0, (downloaded - speed_window_bytes) / elapsed)
                                self._update(
                                    task_id,
                                    downloaded=downloaded,
                                    total=total,
                                    speed=speed,
                                    eta=int((total - downloaded) / speed) if speed > 1 and total > downloaded else 0,
                                )
                                speed_window_start = now
                                speed_window_bytes = downloaded
                                last_report = now
                except _Cancelled:
                    raise
                except Exception as err:
                    last_error = f"连接中断：{err}"
            finally:
                try:
                    response.close()
                except Exception:
                    pass

            if cancel.is_set():
                raise _Cancelled()

            expected = total if total > 0 else 0
            if expected and downloaded < expected:
                last_error = f"连接中断（{downloaded}/{expected} 字节），正在续传…"
                self._update(task_id, downloaded=downloaded, total=expected, speed=0, eta=0)
                time.sleep(0.6 * (attempt + 1))
                continue
            if downloaded <= 0:
                raise RuntimeError("未收到音频数据，音源可能已过期")

            self._update(task_id, downloaded=downloaded, total=total or downloaded, speed=0, eta=0)
            os.replace(part, target)
            self._finish(task_id, song, target)
            return

        raise RuntimeError(last_error or "下载连接多次中断，请重新搜索后再试")

    def _download_hls(self, task_id: str, song: Any, cancel: threading.Event) -> None:
        task = self.get(task_id)
        if not task:
            return
        job = audio.ensure_hls(task["song_id"], song)
        started = time.time()
        while True:
            if cancel.is_set():
                raise _Cancelled()
            job = audio.hls_status(task["song_id"])
            self._update(
                task_id,
                downloaded=int(job.get("progress", 0) * (task.get("total") or 0)),
                total=task.get("total") or 0,
                speed=0,
                eta=0,
            )
            if job.get("status") == "ready":
                break
            if job.get("status") == "error":
                raise RuntimeError(job.get("error") or "HLS 转码失败")
            if time.time() - started > 900:
                raise RuntimeError("HLS 下载超时")
            time.sleep(0.6)
        settings = store.library.settings()
        target = self._target_path(task, Path(settings["download_dir"]))
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(job["path"], target)
        self._update(task_id, downloaded=target.stat().st_size, total=target.stat().st_size)
        self._finish(task_id, song, target)

    # -- helpers ----------------------------------------------------------
    def _target_path(self, task: dict[str, Any], directory: Path) -> Path:
        ext = (task.get("ext") or "mp3").lstrip(".")
        if ext in {"m3u8", "hls"}:
            ext = "m4a"
        stem = audio.safe_filename(f"{task['title']} - {task['singers']}".strip(" -"))
        candidate = directory / f"{stem}.{ext}"
        index = 1
        while candidate.exists():
            candidate = directory / f"{stem} ({index}).{ext}"
            index += 1
        return candidate

    def _finish(self, task_id: str, song: Any, target: Path) -> None:
        task = self.get(task_id)
        if not task:
            return
        settings = store.library.settings()
        if settings.get("save_lyrics", True):
            try:
                lyric = audio.lyric_of(song)
                if lyric:
                    lrc = target.with_suffix(".lrc")
                    if not lrc.exists():
                        lrc.write_text(lyric, encoding="utf-8")
            except Exception:
                pass
        if settings.get("embed_tags", True):
            try:
                from musicdl.modules.utils import SongInfoUtils

                song._save_path = str(target)
                song.work_dir = str(target.parent)
                SongInfoUtils.savelyricsthenwritetagstoaudio(song, overwrite=False)
            except Exception:
                pass
        self._update(
            task_id,
            status="completed",
            downloaded=target.stat().st_size,
            total=target.stat().st_size,
            speed=0,
            eta=0,
            path=str(target),
            finished_at=time.time(),
        )
        mods_system.manager.fire(
            "download:completed",
            {"task": self.get(task_id), "path": str(target)},
        )

    def _update(self, task_id: str, **fields: Any) -> None:
        with self._lock:
            task = self._tasks.get(task_id)
            if not task:
                return
            task.update(fields)
            task["updated_at"] = time.time()
        if task.get("status") in {"completed", "error", "cancelled"}:
            pass

    def completed_paths(self) -> list[str]:
        with self._lock:
            return [t["path"] for t in self._tasks.values() if t.get("status") == "completed" and t.get("path")]

    def scan_download_directory(self) -> int:
        """Index audio files that already exist in the download folder.

        Useful after reinstalling, or when files were downloaded by another
        tool. Existing tasks are left untouched.
        """
        settings = store.library.settings()
        directory = Path(settings["download_dir"]).expanduser()
        if not directory.is_dir():
            return 0
        audio_exts = {".mp3", ".flac", ".m4a", ".aac", ".wav", ".ogg", ".opus", ".ape", ".wv", ".aiff", ".aif", ".wma"}
        with self._lock:
            known = {str(Path(t["path"]).resolve()).lower() for t in self._tasks.values() if t.get("path")}
        added = 0
        for path in directory.iterdir():
            try:
                if not path.is_file() or path.suffix.lower() not in audio_exts:
                    continue
                resolved = str(path.resolve()).lower()
                if resolved in known:
                    continue
                stem = path.stem
                if " - " in stem:
                    title, singers = stem.split(" - ", 1)
                else:
                    title, singers = stem, ""
                stat = path.stat()
                task_id = uuid.uuid4().hex[:12]
                task = {
                    "id": task_id,
                    "song_id": "local:" + uuid.uuid4().hex[:10],
                    "title": title.strip() or stem,
                    "singers": singers.strip() or "本地文件",
                    "album": "",
                    "source": "LocalFile",
                    "source_label": "本地文件",
                    "cover": "",
                    "ext": path.suffix.lstrip("."),
                    "quality": "",
                    "status": "completed",
                    "total": stat.st_size,
                    "downloaded": stat.st_size,
                    "speed": 0,
                    "eta": 0,
                    "path": str(path),
                    "error": "",
                    "created_at": stat.st_mtime,
                    "updated_at": time.time(),
                    "finished_at": stat.st_mtime,
                    "scanned": True,
                }
                with self._lock:
                    self._tasks[task_id] = task
                known.add(resolved)
                added += 1
            except OSError:
                continue
        if added:
            self._persist()
        return added

    def active_count(self) -> int:
        with self._lock:
            return sum(1 for t in self._tasks.values() if t.get("status") in {"downloading", "waiting"})


class _Cancelled(Exception):
    pass


downloads = DownloadManager()
