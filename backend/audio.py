# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
# Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

"""Audio proxying (HTTP Range), cover cache, lyrics and HLS preparation."""
from __future__ import annotations

import hashlib
import os
import re
import shutil
import subprocess
import threading
import time
import warnings
from pathlib import Path
from typing import Any, Iterator
from urllib.parse import unquote, urlparse

import requests
from requests.adapters import HTTPAdapter

from . import config

warnings.filterwarnings("ignore")

_SESSION = requests.Session()
# Never let urllib3 throw connections away because a few audio proxies and
# downloads are hitting the same CDN host at once.
_ADAPTER = HTTPAdapter(pool_connections=32, pool_maxsize=32, max_retries=0, pool_block=True)
_SESSION.mount("http://", _ADAPTER)
_SESSION.mount("https://", _ADAPTER)
_HLS_JOBS: dict[str, dict[str, Any]] = {}
_HLS_LOCK = threading.Lock()


def playable_song(song: Any) -> Any:
    """Return the SongInfo that actually carries a direct URL."""
    episodes = getattr(song, "episodes", None)
    if episodes:
        for eps in episodes:
            try:
                if eps.with_valid_download_url:
                    return eps
            except Exception:
                continue
    return song


def song_headers(song: Any) -> dict[str, str]:
    headers = dict(config.FALLBACK_HEADERS)
    extra = getattr(song, "default_download_headers", None) or {}
    if isinstance(extra, dict):
        for key, value in extra.items():
            if isinstance(value, str) and value:
                headers[str(key)] = value
    return headers


def song_cookies(song: Any) -> dict[str, str]:
    cookies = getattr(song, "default_download_cookies", None) or {}
    if isinstance(cookies, dict):
        return {str(k): str(v) for k, v in cookies.items() if v is not None}
    return {}


def upstream_url(song: Any) -> str | None:
    song = playable_song(song)
    url = getattr(song, "download_url", None)
    if isinstance(url, str) and url.startswith("http"):
        return url
    # Some clients expose objects with a stream url attribute.
    for attr in ("stream_url", "url"):
        value = getattr(url, attr, None)
        if isinstance(value, str) and value.startswith("http"):
            return value
    return None


def open_upstream(song: Any, range_header: str | None = None, timeout: tuple[int, int] = (10, 45)):
    url = upstream_url(song)
    if not url:
        raise ValueError("该歌曲没有可用的直链")
    headers = song_headers(song)
    headers["Accept-Encoding"] = "identity"
    if range_header:
        headers["Range"] = range_header
    response = _SESSION.get(
        url,
        headers=headers,
        cookies=song_cookies(song),
        allow_redirects=True,
        stream=True,
        timeout=timeout,
        verify=False,
    )
    return response


def passthrough_headers(response: requests.Response, include_length: bool = True) -> dict[str, str]:
    keep = {
        "content-type",
        "content-length",
        "content-range",
        "accept-ranges",
        "etag",
        "last-modified",
        "cache-control",
    }
    headers: dict[str, str] = {}
    for key, value in response.headers.items():
        if key.lower() in keep:
            headers[key] = value
    if not include_length:
        for key in [k for k in headers if k.lower() == "content-length"]:
            headers.pop(key, None)
    if "accept-ranges" not in {k.lower() for k in headers}:
        headers["Accept-Ranges"] = "bytes"
    headers.setdefault("Cache-Control", "no-store")
    return headers


def _parse_content_range(value: str | None) -> tuple[int | None, int | None, int | None]:
    """Parse ``bytes start-end/total``."""
    if not value:
        return None, None, None
    match = re.match(r"bytes\s+(\d+)-(\d+)/(\d+|\*)", value.strip(), re.I)
    if not match:
        return None, None, None
    start = int(match.group(1))
    end = int(match.group(2))
    total = None if match.group(3) == "*" else int(match.group(3))
    return start, end, total


def _parse_request_range(value: str | None) -> tuple[int | None, int | None]:
    if not value:
        return None, None
    match = re.match(r"bytes\s*=\s*(\d*)-(\d*)", value.strip(), re.I)
    if not match:
        return None, None
    start = int(match.group(1)) if match.group(1) else None
    end = int(match.group(2)) if match.group(2) else None
    return start, end


def iter_response_bytes(response: requests.Response, chunk_size: int = 65536) -> Iterator[bytes]:
    """Read a streaming response without losing the last partial chunk.

    ``iter_content`` buffers up to ``chunk_size`` and throws the whole buffer
    away when the CDN cuts the connection mid-chunk. ``raw.read1`` returns what
    actually arrived, so a resumed Range request can continue exactly there.
    """
    raw = getattr(response, "raw", None)
    read1 = getattr(raw, "read1", None)
    if callable(read1):
        while True:
            chunk = read1(chunk_size)
            if not chunk:
                return
            yield chunk
        return
    for chunk in response.iter_content(chunk_size=chunk_size):
        if chunk:
            yield chunk


def stream_audio(
    song: Any,
    response: requests.Response,
    start_offset: int = 0,
    expected_length: int | None = None,
    end_offset: int | None = None,
    max_retries: int = 3,
) -> Iterator[bytes]:
    """Yield an upstream audio stream, resuming with Range if the CDN drops it.

    The response must NOT advertise a Content-Length (the route strips it), so
    a short upstream read becomes a normal end-of-stream instead of uvicorn's
    ``Response content shorter than Content-Length`` crash. When the total size
    is known we transparently reconnect and continue from the last byte.
    """
    current = response
    received = 0
    attempt = 0
    while True:
        try:
            for chunk in iter_response_bytes(current):
                if not chunk:
                    continue
                if expected_length is not None:
                    remaining = expected_length - received
                    if remaining <= 0:
                        return
                    if len(chunk) > remaining:
                        chunk = chunk[:remaining]
                received += len(chunk)
                yield chunk
                if expected_length is not None and received >= expected_length:
                    return
        except GeneratorExit:
            raise
        except Exception:
            pass
        finally:
            try:
                current.close()
            except Exception:
                pass

        if expected_length is not None and received >= expected_length:
            return
        if expected_length is None or attempt >= max_retries:
            return

        attempt += 1
        time.sleep(0.35)
        next_start = start_offset + received
        suffix = "" if end_offset is None else str(end_offset)
        try:
            current = open_upstream(song, range_header=f"bytes={next_start}-{suffix}")
        except Exception:
            return
        if current.status_code != 206:
            try:
                current.close()
            except Exception:
                pass
            return
        resumed_at, _, _ = _parse_content_range(current.headers.get("Content-Range"))
        if resumed_at is not None and resumed_at != next_start:
            # A different byte range would corrupt the stream; give up cleanly.
            try:
                current.close()
            except Exception:
                pass
            return


# ---------------------------------------------------------------------------
# Cover cache
# ---------------------------------------------------------------------------

_COVER_EXTS = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif", "image/avif": ".avif"}
_cover_lock = threading.Lock()


def cover_path(url: str) -> Path:
    digest = hashlib.md5(url.encode("utf-8", "ignore")).hexdigest()
    return config.COVER_CACHE_DIR / digest


def fetch_cover(url: str) -> Path | None:
    parsed = urlparse(url)
    if parsed.scheme not in {"http", "https"}:
        return None
    base = cover_path(url)
    with _cover_lock:
        for ext in _COVER_EXTS.values():
            candidate = base.with_suffix(ext)
            if candidate.exists() and candidate.stat().st_size > 0:
                return candidate
    try:
        response = _SESSION.get(
            url,
            headers={"User-Agent": config.FALLBACK_HEADERS["User-Agent"], "Accept": "image/*,*/*"},
            timeout=(6, 15),
            stream=True,
            verify=False,
            allow_redirects=True,
        )
        response.raise_for_status()
        ctype = (response.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        ext = _COVER_EXTS.get(ctype)
        if not ext:
            suffix = Path(parsed.path).suffix.lower()
            ext = suffix if suffix in {".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"} else ".jpg"
        total = 0
        chunks: list[bytes] = []
        for chunk in response.iter_content(32768):
            if not chunk:
                continue
            total += len(chunk)
            if total > 6 * 1024 * 1024:
                response.close()
                return None
            chunks.append(chunk)
        response.close()
        if not chunks:
            return None
        target = base.with_suffix(ext)
        tmp = target.with_suffix(ext + ".part")
        tmp.write_bytes(b"".join(chunks))
        os.replace(tmp, target)
        return target
    except Exception:
        return None


# ---------------------------------------------------------------------------
# HLS -> progressive file preparation
# ---------------------------------------------------------------------------

_HLS_PROGRESS_RE = None


def hls_status(sid: str) -> dict[str, Any]:
    with _HLS_LOCK:
        job = _HLS_JOBS.get(sid)
        if not job:
            return {"status": "idle", "progress": 0}
        return dict(job)


def ensure_hls(sid: str, song: Any) -> dict[str, Any]:
    with _HLS_LOCK:
        job = _HLS_JOBS.get(sid)
        if job and job["status"] in {"preparing", "ready"}:
            return dict(job)
        target = config.HLS_CACHE_DIR / f"{sid}.m4a"
        if target.exists() and target.stat().st_size > 0:
            job = {"status": "ready", "progress": 1.0, "path": str(target), "bytes": target.stat().st_size}
            _HLS_JOBS[sid] = job
            return dict(job)
        _HLS_JOBS[sid] = {"status": "preparing", "progress": 0.0, "path": str(target), "started": time.time()}
        job = dict(_HLS_JOBS[sid])
    threading.Thread(target=_run_hls, args=(sid, song, target), daemon=True).start()
    return job


def _run_hls(sid: str, song: Any, target: Path) -> None:
    url = upstream_url(song)
    ffmpeg = shutil.which("ffmpeg")
    tmp = target.with_suffix(".part.m4a")
    try:
        if not url:
            raise RuntimeError("HLS 直链缺失")
        if not ffmpeg:
            raise RuntimeError("未找到 ffmpeg，无法转码 HLS 音频")
        headers = song_headers(song)
        header_arg = "".join(f"{k}: {v}\r\n" for k, v in headers.items() if k.lower() not in {"host", "accept-encoding"})
        cmd = [
            ffmpeg, "-y", "-nostdin", "-hide_banner", "-loglevel", "error", "-progress", "pipe:1",
            "-headers", header_arg, "-user_agent", headers.get("User-Agent", config.FALLBACK_HEADERS["User-Agent"]),
            "-i", url, "-vn", "-c:a", "aac", "-b:a", "256k", "-movflags", "+faststart", "-f", "mp4", str(tmp),
        ]
        process = subprocess.Popen(
            cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="ignore",
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        duration = float(getattr(song, "duration_s", 0) or 0)
        last_update = 0.0
        started = time.time()
        assert process.stdout is not None
        for line in process.stdout:
            line = line.strip()
            if line.startswith("out_time_us=") or line.startswith("out_time_ms="):
                try:
                    micros = int(line.split("=", 1)[1])
                except Exception:
                    continue
                seconds = micros / 1_000_000
                progress = min(0.98, seconds / duration) if duration else 0.0
                if time.time() - last_update > 0.4:
                    with _HLS_LOCK:
                        _HLS_JOBS[sid] = {"status": "preparing", "progress": round(progress, 3), "path": str(target), "started": started}
                    last_update = time.time()
            if time.time() - started > 600:
                process.kill()
                raise RuntimeError("HLS 转码超时")
        code = process.wait()
        if code != 0 or not tmp.exists() or tmp.stat().st_size == 0:
            raise RuntimeError(f"ffmpeg 转码失败 (code={code})")
        os.replace(tmp, target)
        with _HLS_LOCK:
            _HLS_JOBS[sid] = {"status": "ready", "progress": 1.0, "path": str(target), "bytes": target.stat().st_size}
    except Exception as err:
        try:
            tmp.unlink(missing_ok=True)
        except Exception:
            pass
        with _HLS_LOCK:
            _HLS_JOBS[sid] = {"status": "error", "progress": 0.0, "error": str(err), "path": str(target)}


def cleanup_hls_cache(max_bytes: int = 2 * 1024 * 1024 * 1024) -> None:
    files = sorted(config.HLS_CACHE_DIR.glob("*.m4a"), key=lambda p: p.stat().st_mtime)
    total = sum(p.stat().st_size for p in files)
    for path in files:
        if total <= max_bytes:
            break
        try:
            total -= path.stat().st_size
            path.unlink(missing_ok=True)
        except Exception:
            pass


def lyric_of(song: Any) -> str:
    lyric = getattr(song, "lyric", None)
    if isinstance(lyric, str) and lyric.strip() and lyric not in {"NULL", "null", "None"}:
        return lyric
    return ""


def guess_download_ext(song: Any) -> str:
    ext = (getattr(song, "ext", None) or "").lower().lstrip(".")
    if ext and ext not in {"null", "none"}:
        return ext
    return "mp3"


def safe_filename(name: str, limit: int = 120) -> str:
    bad = set('<>:"/\\|?*') | {chr(i) for i in range(32)}
    cleaned = "".join("_" if ch in bad else ch for ch in name).strip().strip(".")
    cleaned = " ".join(cleaned.split())
    return (cleaned[:limit] or "music").strip()


def open_in_explorer(path: str | Path) -> None:
    target = Path(path)
    if not target.exists():
        return
    if os.name == "nt":
        subprocess.Popen(["explorer", "/select,", str(target)])
    elif os.name == "posix":
        subprocess.Popen(["xdg-open", str(target.parent)])


def open_folder(path: str | Path) -> None:
    target = Path(path)
    target.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        os.startfile(str(target))  # type: ignore[attr-defined]
    elif os.name == "posix":
        subprocess.Popen(["xdg-open", str(target)])


def parse_range(range_header: str | None, total: int) -> tuple[int, int] | None:
    if not range_header or not range_header.startswith("bytes="):
        return None
    spec = range_header.split("=", 1)[1].split(",")[0].strip()
    if "-" not in spec:
        return None
    start_s, end_s = spec.split("-", 1)
    try:
        if start_s == "":
            length = int(end_s)
            start = max(0, total - length)
            end = total - 1
        else:
            start = int(start_s)
            end = int(end_s) if end_s else total - 1
    except Exception:
        return None
    if start > end or start >= total:
        return None
    return start, min(end, total - 1)
