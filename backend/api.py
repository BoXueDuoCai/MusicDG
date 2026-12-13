# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
# Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

"""FastAPI application: search SSE, audio proxy, downloads and library APIs."""
from __future__ import annotations

import asyncio
import base64
import json
import mimetypes
import queue
import threading
import time
from pathlib import Path
from typing import Any
from urllib.parse import unquote

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from . import audio, config, downloads, mods as mods_system, search, sources, store

FRONTEND_DIR = config.BASE_DIR / "frontend"
DOCS_DIR = config.BASE_DIR / "docs"

_TRANSPARENT_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X3QAAAABJRU5ErkJggg=="
)

app = FastAPI(
    title="MusicDG",
    description="聚合 57 个音乐源的本地音乐播放器 API。包含搜索流、音频代理、下载、音乐库和 Mod 扩展接口。",
    version=config.APP_VERSION,
    docs_url="/api/docs",
    redoc_url=None,
    openapi_url="/api/openapi.json",
    swagger_ui_oauth2_redirect_url="/api/docs/oauth2-redirect",
)


@app.middleware("http")
async def no_cache_frontend(request: Request, call_next):
    response = await call_next(request)
    if (
        request.url.path.startswith("/assets/")
        or request.url.path.startswith("/mods/")
        or request.url.path in {"/", "/favicon.svg", "/manifest.webmanifest", "/sw.js", "/LICENSE", "/NOTICE"}
    ):
        response.headers["Cache-Control"] = "no-cache, must-revalidate"
    return response


threading.Thread(target=sources.warmup, name="source-warmup", daemon=True).start()

# Mod system: attach to this app, discover mods/ and load enabled ones.
mods_system.manager.attach(app)
mods_system.manager.scan_and_load()


@app.on_event("startup")
def _fire_mod_startup() -> None:
    mods_system.manager.startup()


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------


def _json_error(status: int, message: str, code: str = "error", extra: dict[str, Any] | None = None) -> JSONResponse:
    payload: dict[str, Any] = {"detail": message, "code": code}
    if extra:
        payload.update(extra)
    return JSONResponse(payload, status_code=status)


def _song_from_body(body: dict[str, Any]) -> dict[str, Any] | None:
    song = body.get("song")
    if isinstance(song, dict) and song.get("id"):
        return song
    if body.get("song_id"):
        return store.get_dto(str(body["song_id"]))
    return None


# ---------------------------------------------------------------------------
# meta / sources / settings
# ---------------------------------------------------------------------------


@app.get("/api/health")
def health(request: Request) -> dict[str, Any]:
    runtime = config.runtime()
    configured = bool(runtime.get("configured"))
    base_url = runtime.get("base_url") if configured else str(request.base_url).rstrip("/")
    return {
        "ok": True,
        "app": config.APP_NAME,
        "version": config.APP_VERSION,
        "time": time.time(),
        "port": runtime.get("port") if configured else request.url.port,
        "host": runtime.get("display_host") if configured else request.url.hostname,
        "base_url": base_url,
    }


@app.get("/api/port")
def api_port(request: Request) -> dict[str, Any]:
    """Tell mods/scripts which port MusicDG actually bound to."""
    runtime = config.runtime()
    if runtime.get("configured") and runtime.get("port"):
        return {
            "port": runtime["port"],
            "host": runtime.get("display_host", "127.0.0.1"),
            "base_url": runtime["base_url"],
            "url": runtime["base_url"] + "/",
        }
    return {
        "port": request.url.port,
        "host": request.url.hostname,
        "base_url": str(request.base_url).rstrip("/"),
        "url": str(request.base_url),
    }


@app.get("/LICENSE")
def license_text() -> Any:
    target = config.BASE_DIR / "LICENSE"
    if target.exists():
        return FileResponse(target, media_type="text/plain; charset=utf-8")
    return _json_error(404, "LICENSE missing", "not_found")


@app.get("/NOTICE")
def notice_text() -> Any:
    target = config.BASE_DIR / "NOTICE"
    if target.exists():
        return FileResponse(target, media_type="text/plain; charset=utf-8")
    return _json_error(404, "NOTICE missing", "not_found")


@app.get("/api/sources")
def api_sources() -> dict[str, Any]:
    catalog = sources.catalog()
    groups = []
    for key in sources.GROUP_ORDER:
        items = [s for s in catalog if s["group"] == key]
        if items:
            groups.append({"key": key, "label": sources.GROUP_LABELS[key], "sources": items})
    settings = store.library.settings()
    enabled = settings.get("enabled_sources") or sources.DEFAULT_SOURCES
    return {
        "groups": groups,
        "sources": catalog,
        "defaults": sources.DEFAULT_SOURCES,
        "enabled": sources.sanitize_sources(enabled),
        "priorities": sources.PRIORITY_RANK,
        "group_order": sources.GROUP_ORDER,
    }


@app.get("/api/settings")
def api_settings() -> dict[str, Any]:
    settings = store.library.settings()
    settings["download_dir_exists"] = Path(settings["download_dir"]).exists()
    settings["default_sources"] = sources.DEFAULT_SOURCES
    settings["version"] = config.APP_VERSION
    settings["data_dir"] = str(config.DATA_DIR)
    runtime = config.runtime()
    configured = bool(runtime.get("configured"))
    settings["port"] = runtime.get("port") if configured else None
    settings["base_url"] = runtime.get("base_url") if configured else None
    try:
        import musicdl

        settings["musicdl_version"] = getattr(musicdl, "__version__", "")
    except Exception:
        settings["musicdl_version"] = ""
    return settings


@app.put("/api/settings")
async def api_update_settings(request: Request) -> Any:
    body = await request.json()
    if not isinstance(body, dict):
        return _json_error(400, "无效的设置", "bad_request")
    patch = dict(body)
    if "search_size" in patch:
        try:
            patch["search_size"] = max(1, int(patch["search_size"]))
        except Exception:
            patch.pop("search_size")
    if "source_timeout" in patch:
        try:
            patch["source_timeout"] = max(10, min(120, int(patch["source_timeout"])))
        except Exception:
            patch.pop("source_timeout")
    if "max_concurrent_downloads" in patch:
        try:
            patch["max_concurrent_downloads"] = max(1, int(patch["max_concurrent_downloads"]))
        except Exception:
            patch.pop("max_concurrent_downloads")
    if "download_dir" in patch and isinstance(patch["download_dir"], str):
        patch["download_dir"] = str(Path(patch["download_dir"]).expanduser())
        try:
            Path(patch["download_dir"]).mkdir(parents=True, exist_ok=True)
        except Exception:
            return _json_error(400, "下载目录不可写，请换一个路径", "bad_download_dir")
    if "enabled_sources" in patch and isinstance(patch["enabled_sources"], list):
        patch["enabled_sources"] = sources.sanitize_sources([str(s) for s in patch["enabled_sources"]])
    settings = store.library.update_settings(patch)
    return settings


@app.get("/api/stats")
def api_stats() -> dict[str, Any]:
    favorites = store.library.favorites()
    playlists = store.library.playlists()
    history = store.library.history(limit=500)
    return {
        "favorites": len(favorites),
        "playlists": len(playlists),
        "history": len(history),
        "downloads": len([t for t in downloads.downloads.list() if t.get("status") == "completed"]),
        "active_downloads": downloads.downloads.active_count(),
        "version": config.APP_VERSION,
    }


# ---------------------------------------------------------------------------
# search
# ---------------------------------------------------------------------------


@app.post("/api/search")
async def api_search(request: Request) -> Any:
    body = await request.json()
    query = str(body.get("query") or "").strip()
    if not query:
        return _json_error(400, "请输入搜索关键词", "empty_query")
    if len(query) > 80:
        query = query[:80]
    settings = store.library.settings()
    wanted = sources.sanitize_sources(body.get("sources") or settings.get("enabled_sources") or sources.DEFAULT_SOURCES)
    try:
        size = int(body.get("size") or settings.get("search_size", 5))
    except Exception:
        size = int(settings.get("search_size", 5))
    size = max(1, size)
    try:
        timeout = int(body.get("timeout") or settings.get("source_timeout", 35))
    except Exception:
        timeout = int(settings.get("source_timeout", 35))
    timeout = max(10, min(120, timeout))
    session = search.manager.start(query, wanted, size, timeout)
    keywords = store.library.add_keyword(query)
    return {"search_id": session.id, "query": query, "sources": wanted, "size": size, "timeout": timeout, "recent": keywords}


@app.get("/api/search/{search_id}/events")
async def api_search_events(search_id: str, request: Request, after: int = 0) -> Any:
    session = search.manager.get(search_id)
    if not session:
        return _json_error(404, "搜索会话不存在或已过期", "search_expired")
    last_id = request.headers.get("last-event-id")
    if last_id and last_id.isdigit():
        after = max(after, int(last_id))

    async def generator():
        cursor = after
        last_ping = time.time()
        while True:
            events, finished = session.snapshot(cursor)
            for item in events:
                cursor = item["seq"]
                payload = json.dumps(item["data"], ensure_ascii=False)
                yield f"id: {item['seq']}\nevent: {item['event']}\ndata: {payload}\n\n"
            if finished:
                break
            if await request.is_disconnected():
                break
            now = time.time()
            if now - last_ping > 12:
                last_ping = now
                yield ": keep-alive\n\n"
            await asyncio.sleep(0.08)

    return StreamingResponse(
        generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no", "Connection": "keep-alive"},
    )


@app.get("/api/search/{search_id}/snapshot")
def api_search_snapshot(search_id: str) -> Any:
    session = search.manager.get(search_id)
    if not session:
        return _json_error(404, "搜索会话不存在或已过期", "search_expired")
    events, finished = session.snapshot(0)
    return {"events": events, "finished": finished}


@app.post("/api/search/{search_id}/cancel")
def api_search_cancel(search_id: str) -> Any:
    ok = search.manager.cancel(search_id)
    if not ok:
        return _json_error(404, "搜索会话不存在", "search_expired")
    return {"ok": True}


# ---------------------------------------------------------------------------
# songs / playback
# ---------------------------------------------------------------------------


@app.get("/api/song/{song_id}")
def api_song(song_id: str) -> Any:
    dto = store.get_dto(song_id)
    if not dto:
        return _json_error(404, "歌曲缓存已失效", "song_expired")
    song = store.get_song(song_id)
    return {"song": dto, "playable": song is not None and audio.upstream_url(song) is not None}


@app.post("/api/songs/ensure")
async def api_song_ensure(request: Request) -> Any:
    body = await request.json()
    dto = _song_from_body(body)
    if not dto:
        return _json_error(400, "缺少歌曲信息", "bad_request")
    song_id = str(dto.get("id"))
    if store.get_song(song_id):
        return {"song": store.get_dto(song_id) or dto, "resolved": False}
    refreshed = await asyncio.to_thread(search.resolve_song, dto)
    if not refreshed:
        return _json_error(404, "未能重新解析该歌曲的音源，请重新搜索", "resolve_failed")
    return {"song": refreshed, "resolved": True}


@app.api_route("/api/audio/{song_id}", methods=["GET", "HEAD"])
def api_audio(song_id: str, request: Request) -> Any:
    entry = store.get_entry(song_id)
    if not entry or entry.get("song") is None:
        return _json_error(409, "音源直链已失效，需要重新解析", "needs_resolve")
    song = entry["song"]
    protocol = (getattr(song, "protocol", "HTTP") or "HTTP").upper()
    if protocol == "HLS":
        job = audio.ensure_hls(song_id, song)
        if job.get("status") != "ready":
            return _json_error(409, "正在准备 HLS 音频", "hls_preparing", {"hls": job})
        return FileResponse(job["path"], media_type="audio/mp4", headers={"Cache-Control": "no-store"})

    range_header = request.headers.get("range")
    try:
        response = audio.open_upstream(song, range_header=range_header)
    except Exception as err:
        return _json_error(502, f"上游音频连接失败：{err}", "upstream_error")
    if response.status_code >= 400:
        try:
            response.close()
        except Exception:
            pass
        return _json_error(502, f"上游音频返回 {response.status_code}", "upstream_error", {"upstream_status": response.status_code})

    headers = audio.passthrough_headers(response, include_length=False)
    media_type = headers.get("content-type") or mimetypes.guess_type(audio.upstream_url(song) or "")[0] or "audio/mpeg"
    status = 206 if response.status_code == 206 else 200
    if request.method.upper() == "HEAD":
        headers["Content-Length"] = response.headers.get("Content-Length", "")
        try:
            response.close()
        except Exception:
            pass
        return Response(status_code=status, headers=headers, media_type=media_type)

    # Work out how many bytes this response should contain so the generator can
    # reconnect with Range if the CDN cuts the stream.
    up_start, up_end, up_total = audio._parse_content_range(response.headers.get("Content-Range"))
    req_start, req_end = audio._parse_request_range(range_header)
    is_suffix_request = req_start is None and req_end is not None
    if response.status_code == 206:
        start = up_start if up_start is not None else (req_start or 0)
        end = up_end if up_end is not None else req_end
        # Some CDNs ignore the end of a Range request. Clip locally so the
        # browser receives exactly the bytes it asked for. Suffix ranges
        # (``bytes=-1000``) are resolved by the upstream Content-Range.
        if not is_suffix_request and req_end is not None and (end is None or req_end < end):
            end = req_end
    else:
        start, end = 0, None
    if response.status_code == 206 and end is not None and up_total is not None:
        headers["Content-Range"] = f"bytes {start}-{end}/{up_total}"
    upstream_length = response.headers.get("Content-Length")
    try:
        expected = int(upstream_length) if upstream_length else None
    except ValueError:
        expected = None
    if up_end is not None and end is not None and end < up_end:
        expected = end - start + 1
    if expected is None and response.status_code == 206 and up_total is not None:
        expected = (up_total - start) if end is None else (end - start + 1)
    if response.status_code == 200 and up_total is not None:
        expected = up_total

    return StreamingResponse(
        audio.stream_audio(
            song,
            response,
            start_offset=start,
            expected_length=expected,
            end_offset=end,
        ),
        status_code=status,
        headers=headers,
        media_type=media_type,
    )


@app.get("/api/hls/{song_id}/status")
def api_hls_status(song_id: str) -> Any:
    entry = store.get_entry(song_id)
    if not entry or entry.get("song") is None:
        return _json_error(409, "音源直链已失效，需要重新解析", "needs_resolve")
    return audio.ensure_hls(song_id, entry["song"])


@app.get("/api/lyric/{song_id}")
def api_lyric(song_id: str) -> Any:
    song = store.get_song(song_id)
    if not song:
        return _json_error(404, "歌词不可用", "lyric_missing")
    lyric = audio.lyric_of(song)
    if not lyric:
        return Response(status_code=204)
    return Response(content=lyric, media_type="text/plain; charset=utf-8", headers={"Cache-Control": "no-store"})


@app.get("/api/image")
def api_image(u: str) -> Any:
    url = unquote(u)
    path = audio.fetch_cover(url)
    if not path:
        # Transparent 1x1 PNG: the CSS gradient + music glyph shows instead and
        # the browser does not log a 404 for every dead cover URL.
        return Response(content=_TRANSPARENT_PNG, media_type="image/png", headers={"Cache-Control": "public, max-age=300"})
    return FileResponse(path, headers={"Cache-Control": "public, max-age=604800"})


# ---------------------------------------------------------------------------
# downloads
# ---------------------------------------------------------------------------


@app.get("/api/downloads")
def api_downloads() -> dict[str, Any]:
    settings = store.library.settings()
    return {
        "tasks": downloads.downloads.list(),
        "active": downloads.downloads.active_count(),
        "download_dir": settings["download_dir"],
    }


@app.post("/api/downloads")
async def api_download_create(request: Request) -> Any:
    body = await request.json()
    dto = _song_from_body(body)
    if not dto:
        return _json_error(400, "缺少歌曲信息", "bad_request")
    try:
        task = downloads.downloads.create(str(dto["id"]), dto)
    except ValueError as err:
        return _json_error(409, str(err), "needs_resolve")
    return {"task": task}


@app.post("/api/downloads/scan")
def api_downloads_scan() -> Any:
    added = downloads.downloads.scan_download_directory()
    return {"added": added, "tasks": downloads.downloads.list()}


@app.post("/api/downloads/{task_id}/cancel")
def api_download_cancel(task_id: str) -> Any:
    if not downloads.downloads.cancel(task_id):
        return _json_error(404, "下载任务不存在", "not_found")
    return {"ok": True}


@app.post("/api/downloads/{task_id}/retry")
def api_download_retry(task_id: str) -> Any:
    task = downloads.downloads.retry(task_id)
    if not task:
        return _json_error(404, "下载任务不存在", "not_found")
    return {"task": task}


@app.delete("/api/downloads/{task_id}")
def api_download_remove(task_id: str) -> Any:
    downloads.downloads.remove(task_id)
    return {"ok": True}


@app.post("/api/downloads/{task_id}/reveal")
def api_download_reveal(task_id: str) -> Any:
    task = downloads.downloads.get(task_id)
    if not task or not task.get("path"):
        return _json_error(404, "文件不存在", "not_found")
    audio.open_in_explorer(task["path"])
    return {"ok": True}


@app.post("/api/open-download-dir")
def api_open_download_dir() -> Any:
    path = Path(store.library.settings()["download_dir"])
    audio.open_folder(path)
    return {"ok": True, "path": str(path)}


# ---------------------------------------------------------------------------
# favorites
# ---------------------------------------------------------------------------


@app.get("/api/favorites")
def api_favorites() -> dict[str, Any]:
    return {"items": store.library.favorites()}


@app.post("/api/favorites")
async def api_favorite_add(request: Request) -> Any:
    body = await request.json()
    dto = _song_from_body(body)
    if not dto:
        return _json_error(400, "缺少歌曲信息", "bad_request")
    store.library.add_favorite(dto)
    store.remember_dto(dto)
    return {"ok": True, "song_id": dto["id"]}


@app.delete("/api/favorites/{song_id}")
def api_favorite_remove(song_id: str) -> Any:
    return {"ok": store.library.remove_favorite(song_id)}


# ---------------------------------------------------------------------------
# playlists
# ---------------------------------------------------------------------------


@app.get("/api/playlists")
def api_playlists() -> dict[str, Any]:
    return {"items": store.library.playlists()}


@app.post("/api/playlists")
async def api_playlist_create(request: Request) -> Any:
    body = await request.json()
    name = str(body.get("name") or "").strip()
    if not name:
        return _json_error(400, "歌单名称不能为空", "bad_request")
    return {"playlist": store.library.create_playlist(name[:60])}


@app.patch("/api/playlists/{playlist_id}")
async def api_playlist_rename(playlist_id: str, request: Request) -> Any:
    body = await request.json()
    name = str(body.get("name") or "").strip()
    if not name:
        return _json_error(400, "歌单名称不能为空", "bad_request")
    if not store.library.rename_playlist(playlist_id, name[:60]):
        return _json_error(404, "歌单不存在", "not_found")
    return {"ok": True}


@app.delete("/api/playlists/{playlist_id}")
def api_playlist_delete(playlist_id: str) -> Any:
    return {"ok": store.library.delete_playlist(playlist_id)}


@app.get("/api/playlists/{playlist_id}")
def api_playlist_detail(playlist_id: str) -> Any:
    items = store.library.playlist_items(playlist_id)
    playlists = {p["id"]: p for p in store.library.playlists()}
    if playlist_id not in playlists:
        return _json_error(404, "歌单不存在", "not_found")
    return {"playlist": playlists[playlist_id], "items": items}


@app.post("/api/playlists/{playlist_id}/items")
async def api_playlist_add(playlist_id: str, request: Request) -> Any:
    body = await request.json()
    dto = _song_from_body(body)
    if not dto:
        return _json_error(400, "缺少歌曲信息", "bad_request")
    store.library.add_to_playlist(playlist_id, dto)
    store.remember_dto(dto)
    return {"ok": True}


@app.delete("/api/playlists/{playlist_id}/items/{song_id}")
def api_playlist_remove(playlist_id: str, song_id: str) -> Any:
    return {"ok": store.library.remove_from_playlist(playlist_id, song_id)}


# ---------------------------------------------------------------------------
# history
# ---------------------------------------------------------------------------


@app.get("/api/history")
def api_history(limit: int = 200) -> dict[str, Any]:
    return {"items": store.library.history(limit=max(1, min(500, limit)))}


@app.post("/api/history")
async def api_history_add(request: Request) -> Any:
    body = await request.json()
    dto = _song_from_body(body)
    if not dto:
        return _json_error(400, "缺少歌曲信息", "bad_request")
    store.library.add_history(dto)
    store.remember_dto(dto)
    return {"ok": True}


@app.delete("/api/history")
def api_history_clear() -> Any:
    store.library.clear_history()
    return {"ok": True}


# ---------------------------------------------------------------------------
# mods
# ---------------------------------------------------------------------------


@app.get("/api/mods")
def api_mods() -> dict[str, Any]:
    return mods_system.manager.list_public()


@app.post("/api/mods/scan")
def api_mods_scan() -> dict[str, Any]:
    mods_system.manager.scan(load=True)
    return mods_system.manager.list_public()


@app.post("/api/mods/install")
async def api_mods_install(request: Request) -> Any:
    body = await request.json()
    source = body.get("path") if isinstance(body, dict) else None
    if not source:
        return _json_error(400, "缺少 Mod 文件夹路径", "bad_request")
    info, error = mods_system.manager.install_from_path(str(source))
    if info is None:
        return _json_error(400, error or "安装失败", "mod_install_failed")
    return {"mod": info.public(), "mods": mods_system.manager.list_public()}


@app.post("/api/mods/reload-all")
def api_mods_reload_all() -> dict[str, Any]:
    mods_system.manager.scan(load=True)
    for mod_id, info in list(mods_system.manager.mods.items()):
        if info.enabled:
            mods_system.manager.reload(mod_id)
    return mods_system.manager.list_public()


@app.post("/api/mods/open-dir")
def api_mods_open_dir() -> Any:
    audio.open_folder(mods_system.MODS_DIR)
    return {"ok": True, "path": str(mods_system.MODS_DIR)}


@app.get("/api/mods/events")
async def api_mod_events(request: Request) -> Any:
    subscriber = mods_system.bus.subscribe()

    async def generator():
        try:
            last_ping = time.time()
            while True:
                if await request.is_disconnected():
                    break
                try:
                    message = subscriber.get_nowait()
                except queue.Empty:
                    if time.time() - last_ping > 10:
                        last_ping = time.time()
                        yield ": keep-alive\n\n"
                    await asyncio.sleep(0.45)
                    continue
                yield f"data: {json.dumps(message, ensure_ascii=False)}\n\n"
        finally:
            mods_system.bus.unsubscribe(subscriber)

    return StreamingResponse(
        generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no", "Connection": "keep-alive"},
    )


@app.get("/api/mods/{mod_id}/review")
def api_mod_review(mod_id: str) -> Any:
    info = mods_system.manager.get(mod_id)
    if info is None:
        return _json_error(404, "Mod 不存在", "mod_not_found")
    return info.review()


@app.post("/api/mods/{mod_id}/enable")
async def api_mod_enable(mod_id: str, request: Request) -> Any:
    body = await request.json()
    enabled = bool(body.get("enabled"))
    confirm = bool(body.get("confirm"))
    info = mods_system.manager.get(mod_id)
    if info is None:
        return _json_error(404, "Mod 不存在", "mod_not_found")
    if enabled and info.risk[0] == "high" and not confirm:
        return _json_error(
            428,
            "该 Mod 属于高风险扩展，需要阅读审查信息并确认后才能启用",
            "mod_risk_confirmation_required",
            {"risk": "high", "reasons": info.risk[1], "review": info.review()},
        )
    info = mods_system.manager.set_enabled(mod_id, enabled)
    if info is None:
        return _json_error(404, "Mod 不存在", "mod_not_found")
    return {"mod": info.public()}


@app.post("/api/mods/{mod_id}/reload")
def api_mod_reload(mod_id: str) -> Any:
    info = mods_system.manager.reload(mod_id)
    if info is None:
        return _json_error(404, "Mod 不存在", "mod_not_found")
    return {"mod": info.public()}


@app.get("/api/mods/{mod_id}/settings")
def api_mod_settings(mod_id: str) -> Any:
    settings = mods_system.manager.settings_for(mod_id)
    if settings is None:
        return _json_error(404, "Mod 不存在", "mod_not_found")
    return {"settings": settings}


@app.put("/api/mods/{mod_id}/settings")
async def api_mod_settings_update(mod_id: str, request: Request) -> Any:
    body = await request.json()
    if not isinstance(body, dict):
        return _json_error(400, "设置必须是 JSON 对象", "bad_request")
    settings = mods_system.manager.update_settings_for(mod_id, body)
    if settings is None:
        return _json_error(404, "Mod 不存在", "mod_not_found")
    return {"settings": settings}


@app.post("/api/mods/{mod_id}/publish")
async def api_mod_publish(mod_id: str, request: Request) -> Any:
    body = await request.json()
    if not isinstance(body, dict) or not body.get("type"):
        return _json_error(400, "缺少事件 type", "bad_request")
    mods_system.bus.publish(mod_id, str(body["type"]), body.get("data"))
    return {"ok": True}


@app.get("/mods/{mod_id}/{asset_path:path}")
def api_mod_asset(mod_id: str, asset_path: str) -> Any:
    target = mods_system.manager.asset(mod_id, asset_path)
    if target is None:
        return _json_error(404, "Mod 资源不存在", "not_found")
    media_type = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
    return FileResponse(target, media_type=media_type)


# ---------------------------------------------------------------------------
# static frontend
# ---------------------------------------------------------------------------

if DOCS_DIR.exists():
    app.mount("/docs", StaticFiles(directory=str(DOCS_DIR), html=True), name="docs")

if (FRONTEND_DIR / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIR / "assets")), name="assets")


@app.get("/")
def index() -> Any:
    target = FRONTEND_DIR / "index.html"
    if not target.exists():
        return JSONResponse({"detail": "frontend missing", "code": "frontend_missing"}, status_code=500)
    return FileResponse(target, media_type="text/html")


@app.get("/favicon.svg")
def favicon() -> Any:
    target = FRONTEND_DIR / "favicon.svg"
    if target.exists():
        return FileResponse(target, media_type="image/svg+xml")
    return Response(status_code=404)


@app.get("/manifest.webmanifest")
def manifest() -> Any:
    target = FRONTEND_DIR / "manifest.webmanifest"
    if target.exists():
        return FileResponse(target, media_type="application/manifest+json")
    return _json_error(404, "manifest missing", "not_found")


@app.get("/sw.js")
def service_worker() -> Any:
    target = FRONTEND_DIR / "sw.js"
    if target.exists():
        return FileResponse(
            target,
            media_type="text/javascript",
            headers={"Service-Worker-Allowed": "/", "Cache-Control": "no-cache, must-revalidate"},
        )
    return _json_error(404, "service worker missing", "not_found")


@app.get("/{path:path}")
def spa_fallback(path: str) -> Any:
    if path.startswith("api/"):
        return _json_error(404, "接口不存在", "not_found")
    target = FRONTEND_DIR / "index.html"
    if target.exists():
        return FileResponse(target, media_type="text/html")
    return _json_error(404, "页面不存在", "not_found")
