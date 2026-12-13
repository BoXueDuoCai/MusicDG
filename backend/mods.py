# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
# Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

"""MusicDG mod (plugin) system.

A mod is a folder under ``mods/`` with a ``mod.json`` manifest and optionally:

* ``main.py``    – Python backend, ``setup(ctx)`` registers routes/hooks
* ``client.js``  – frontend ES module, ``export default function activate(MusicDG, info)``
* any assets     – served from ``/mods/<id>/<file>``

Mods are trusted, user-installed code. They run in-process with full Python
permissions and, in the browser, with full DOM/JS permissions. Only install
mods you trust.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import mimetypes
import queue
import re
import sys
import threading
import time
import traceback
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from fastapi import APIRouter, FastAPI
from fastapi.responses import FileResponse

from . import config

MODS_DIR = config.BASE_DIR / "mods"
MOD_DATA_DIR = config.DATA_DIR / "mod_data"
STATE_PATH = config.DATA_DIR / "mods_state.json"
MOD_LOG_PATH = config.LOG_DIR / "mods.log"
API_VERSION = 1
MOD_ID_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9_-]{1,39}$")

MODS_DIR.mkdir(parents=True, exist_ok=True)
MOD_DATA_DIR.mkdir(parents=True, exist_ok=True)

_HIGH_PERMISSIONS = {"filesystem", "process", "native", "python", "exec", "shell"}
_MEDIUM_PERMISSIONS = {"api.routes", "hooks", "storage", "server.events", "network", "ui.player", "ui.window", "player.control"}
_RISK_WEIGHT = {"low": 0, "medium": 1, "high": 2}


def _compute_risk(info: "ModInfo") -> tuple[str, list[str]]:
    reasons: list[str] = []
    level = "low"
    if (info.path / info.entry).is_file():
        level = "high"
        reasons.append("包含 Python 后端代码，会在 MusicDG 进程内执行")
    permissions = {str(p) for p in (info.manifest.get("permissions") or [])}
    if permissions & _HIGH_PERMISSIONS:
        level = "high"
        reasons.append("声明了高危权限：" + ", ".join(sorted(permissions & _HIGH_PERMISSIONS)))
    if permissions & _MEDIUM_PERMISSIONS:
        if _RISK_WEIGHT[level] < 1:
            level = "medium"
        reasons.append("声明了敏感权限：" + ", ".join(sorted(permissions & _MEDIUM_PERMISSIONS)))
    declared = str(info.manifest.get("risk_level") or "").lower()
    if declared in _RISK_WEIGHT and _RISK_WEIGHT[declared] > _RISK_WEIGHT[level]:
        level = declared
        reasons.append(f"Mod 自行声明风险等级：{declared}")
    if not reasons and info.frontend:
        reasons.append("包含前端脚本，可以修改界面与页面状态")
    return level, reasons


def log(message: str) -> None:
    try:
        with open(MOD_LOG_PATH, "a", encoding="utf-8") as fp:
            fp.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {message}\n")
    except Exception:
        pass


class ModEventBus:
    """Server -> browser realtime events (SSE)."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: set[queue.Queue] = set()

    def subscribe(self) -> queue.Queue:
        q: queue.Queue = queue.Queue(maxsize=300)
        with self._lock:
            self._subscribers.add(q)
        return q

    def unsubscribe(self, q: queue.Queue) -> None:
        with self._lock:
            self._subscribers.discard(q)

    def publish(self, mod_id: str, event_type: str, data: Any) -> None:
        message = {"mod": mod_id, "type": event_type, "data": data, "at": time.time()}
        with self._lock:
            subscribers = list(self._subscribers)
        for q in subscribers:
            try:
                q.put_nowait(message)
            except queue.Full:
                try:
                    q.get_nowait()
                    q.put_nowait(message)
                except Exception:
                    pass


bus = ModEventBus()


@dataclass
class ModInfo:
    id: str
    path: Path
    manifest: dict[str, Any]
    enabled: bool = False
    loaded: bool = False
    error: str = ""
    ctx: "ModContext | None" = None
    module: Any = None
    routes: list[Any] = field(default_factory=list)

    @property
    def entry(self) -> str:
        return str(self.manifest.get("backend") or "main.py")

    @property
    def frontend(self) -> str:
        return str(self.manifest.get("frontend") or "")

    @property
    def styles(self) -> list[str]:
        value = self.manifest.get("styles") or []
        if isinstance(value, str):
            value = [value]
        return [str(v) for v in value if v]

    @property
    def risk(self) -> tuple[str, list[str]]:
        return _compute_risk(self)

    def review(self) -> dict[str, Any]:
        level, reasons = self.risk
        files = []
        total = 0
        for path in sorted(self.path.rglob("*")):
            if not path.is_file():
                continue
            try:
                size = path.stat().st_size
            except OSError:
                continue
            total += size
            item = {"path": str(path.relative_to(self.path)).replace("\\", "/"), "size": size}
            if size <= 5 * 1024 * 1024:
                digest = hashlib.sha256()
                try:
                    with open(path, "rb") as fp:
                        for chunk in iter(lambda: fp.read(65536), b""):
                            digest.update(chunk)
                    item["sha256"] = digest.hexdigest()
                except OSError:
                    pass
            files.append(item)
        return {
            "id": self.id,
            "risk": level,
            "reasons": reasons,
            "permissions": self.manifest.get("permissions", []),
            "manifest": self.manifest,
            "files": files,
            "total_size": total,
            "backend": (self.path / self.entry).is_file(),
            "frontend": bool(self.frontend),
        }

    def public(self) -> dict[str, Any]:
        base = f"/mods/{self.id}"
        risk, reasons = self.risk
        return {
            "id": self.id,
            "name": self.manifest.get("name", self.id),
            "version": str(self.manifest.get("version", "0.0.0")),
            "description": self.manifest.get("description", ""),
            "author": self.manifest.get("author", ""),
            "homepage": self.manifest.get("homepage", ""),
            "api_version": self.manifest.get("api_version", API_VERSION),
            "enabled": self.enabled,
            "loaded": self.loaded,
            "error": self.error,
            "risk": risk,
            "risk_reasons": reasons,
            "permissions": self.manifest.get("permissions", []),
            "has_backend": (self.path / self.entry).is_file(),
            "frontend": f"{base}/{self.frontend}" if self.frontend else "",
            "styles": [f"{base}/{s}" for s in self.styles],
            "settings": self.ctx.settings if self.ctx else {},
            "route_count": len(self.routes),
            "is_example": bool(self.manifest.get("example")),
        }


class ModContext:
    """Everything a backend mod can touch."""

    def __init__(self, info: ModInfo, manager: "ModManager"):
        self.mod_id = info.id
        self.manifest = info.manifest
        self.manager = manager
        self.info = info
        self.data_dir = MOD_DATA_DIR / info.id
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self._handlers: dict[str, list[Callable[[dict[str, Any]], Any]]] = {}
        self._cleanups: list[Callable[[], Any]] = []
        self._routes: list[Any] = []
        self._settings_lock = threading.RLock()

    # -- routes -----------------------------------------------------------
    @property
    def app(self) -> FastAPI:
        assert self.manager.app is not None, "mod manager is not attached to an app"
        return self.manager.app

    @property
    def port(self) -> int:
        return int(config.runtime().get("port") or 8899)

    @property
    def base_url(self) -> str:
        return str(config.runtime().get("base_url") or f"http://127.0.0.1:{self.port}")

    def route(self, path: str, methods: list[str] | tuple[str, ...] = ("GET",), **kwargs: Any):
        """Register an HTTP route under ``/api/mods/<id><path>``."""
        if not path.startswith("/"):
            path = "/" + path

        def decorator(func: Callable[..., Any]):
            name = kwargs.pop("name", f"mod_{self.mod_id}_{func.__name__}".replace("-", "_"))
            router = APIRouter()
            router.add_api_route(path, func, methods=[m.upper() for m in methods], name=name, **kwargs)
            before = {id(route) for route in self.app.router.routes}
            self.app.include_router(router, prefix=f"/api/mods/{self.mod_id}", tags=[f"mod:{self.mod_id}"])
            added = [route for route in self.app.router.routes if id(route) not in before]
            # The SPA catch-all is registered at module import time; routes added
            # later must be inserted before it, otherwise it swallows every path.
            self.manager.insert_routes(added)
            for route in added:
                self._routes.append(route)
                self.info.routes.append(route)
            self.manager.invalidate_openapi()
            return func

        return decorator

    def get(self, path: str, **kwargs: Any):
        return self.route(path, methods=["GET"], **kwargs)

    def post(self, path: str, **kwargs: Any):
        return self.route(path, methods=["POST"], **kwargs)

    def put(self, path: str, **kwargs: Any):
        return self.route(path, methods=["PUT"], **kwargs)

    def delete(self, path: str, **kwargs: Any):
        return self.route(path, methods=["DELETE"], **kwargs)

    # -- events -----------------------------------------------------------
    def on(self, event: str, handler: Callable[[dict[str, Any]], Any]) -> None:
        """Subscribe to a backend hook event (``search:start`` etc.)."""
        self._handlers.setdefault(event, []).append(handler)

    def add_music_source(
        self,
        key: str,
        label: str,
        search: Callable[..., Any],
        *,
        description: str = "",
        group: str = "mods",
        priority: int = 99,
        default_enabled: bool = False,
    ) -> dict[str, Any]:
        """Add a search source to the MusicDG source catalog.

        ``search(query, size=5, timeout=30)`` must return a list (or generator)
        of dicts with at least ``title`` and a direct ``download_url``.
        """
        from . import sources as sources_module

        descriptor = sources_module.register_mod_source(
            self.mod_id,
            key,
            label,
            search,
            description=description,
            group=group,
            priority=priority,
            default_enabled=default_enabled,
        )
        self.cleanup(lambda: sources_module.unregister_mod_source(key))
        self.log(f"registered music source {key}")
        return descriptor

    def publish(self, event_type: str, data: Any) -> None:
        """Push a realtime event to every connected browser."""
        bus.publish(self.mod_id, event_type, data)

    # -- persistent settings ---------------------------------------------
    @property
    def settings_path(self) -> Path:
        return self.data_dir / "settings.json"

    @property
    def settings(self) -> dict[str, Any]:
        with self._settings_lock:
            try:
                return json.loads(self.settings_path.read_text(encoding="utf-8"))
            except Exception:
                return {}

    def get_setting(self, key: str, default: Any = None) -> Any:
        return self.settings.get(key, default)

    def set_setting(self, key: str, value: Any) -> dict[str, Any]:
        with self._settings_lock:
            data = self.settings
            data[key] = value
            self.settings_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
            return data

    def update_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        with self._settings_lock:
            data = self.settings
            data.update(patch)
            self.settings_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
            return data

    # -- misc -------------------------------------------------------------
    def cleanup(self, func: Callable[[], Any]) -> None:
        """Register a callback invoked when the mod is disabled/reloaded."""
        self._cleanups.append(func)

    def log(self, message: str) -> None:
        log(f"[{self.mod_id}] {message}")

    def publish_async(self, event_type: str, data: Any) -> None:
        threading.Thread(target=bus.publish, args=(self.mod_id, event_type, data), daemon=True).start()


class ModManager:
    def __init__(self) -> None:
        self.app: FastAPI | None = None
        self.mods: dict[str, ModInfo] = {}
        self._lock = threading.RLock()
        self._startup_fired = False
        self._load_state()

    # -- state ------------------------------------------------------------
    def _load_state(self) -> None:
        try:
            self.state = json.loads(STATE_PATH.read_text(encoding="utf-8"))
        except Exception:
            self.state = {"version": 1, "enabled": {}}
        if not isinstance(self.state.get("enabled"), dict):
            self.state["enabled"] = {}

    def _save_state(self) -> None:
        try:
            STATE_PATH.write_text(json.dumps(self.state, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception as err:
            log(f"failed to save mod state: {err}")

    def attach(self, app: FastAPI) -> None:
        self.app = app

    def invalidate_openapi(self) -> None:
        if self.app is not None:
            self.app.openapi_schema = None

    def insert_routes(self, added: list[Any]) -> None:
        """Place dynamically added routes before the SPA catch-all."""
        if self.app is None or not added:
            return
        added_ids = {id(route) for route in added}
        routes = [route for route in self.app.router.routes if id(route) not in added_ids]
        index = next(
            (i for i, route in enumerate(routes) if getattr(route, "path", "") == "/{path:path}"),
            len(routes),
        )
        routes[index:index] = added
        self.app.router.routes = routes
        self.invalidate_openapi()

    # -- discovery / lifecycle -------------------------------------------
    def scan(self, *, load: bool = True) -> list[ModInfo]:
        with self._lock:
            found: dict[str, ModInfo] = {}
            for directory in sorted(MODS_DIR.iterdir()):
                if not directory.is_dir() or directory.name.startswith((".", "_")):
                    continue
                manifest_path = directory / "mod.json"
                if not manifest_path.is_file():
                    continue
                try:
                    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
                except Exception as err:
                    log(f"invalid manifest in {directory.name}: {err}")
                    continue
                mod_id = str(manifest.get("id") or directory.name)
                if not MOD_ID_RE.match(mod_id):
                    log(f"invalid mod id: {mod_id!r} in {directory.name}")
                    continue
                if mod_id != directory.name:
                    log(f"mod id {mod_id!r} does not match folder {directory.name!r}")
                if int(manifest.get("api_version", API_VERSION)) > API_VERSION:
                    log(f"mod {mod_id} requires api_version {manifest.get('api_version')}")
                enabled_state = self.state.get("enabled", {}).get(mod_id)
                enabled = bool(manifest.get("default_enabled", False)) if enabled_state is None else bool(enabled_state)
                old = self.mods.get(mod_id)
                if old is not None and old.loaded:
                    if enabled:
                        # Keep the live context/routes; only refresh metadata.
                        old.path = directory
                        old.manifest = manifest
                        old.enabled = True
                        found[mod_id] = old
                        continue
                    self._unload(old)
                info = ModInfo(id=mod_id, path=directory, manifest=manifest)
                info.enabled = enabled
                found[mod_id] = info

            # Unload mods that disappeared from disk.
            for mod_id in list(self.mods):
                if mod_id not in found:
                    old = self.mods[mod_id]
                    if old.loaded:
                        self._unload(old)
                    self.mods.pop(mod_id, None)

            self.mods = found
            for info in self.mods.values():
                if info.enabled and load:
                    self._load(info)
            return list(self.mods.values())

    def scan_and_load(self) -> list[ModInfo]:
        return self.scan(load=True)

    def _load(self, info: ModInfo) -> None:
        with self._lock:
            if info.loaded:
                return
            info.error = ""
            entry_path = info.path / info.entry
            if not entry_path.is_file():
                info.loaded = False
                return
            ctx = ModContext(info, self)
            module_name = f"musicdg_mod_{info.id.replace('-', '_')}"
            try:
                spec = importlib.util.spec_from_file_location(module_name, entry_path)
                if spec is None or spec.loader is None:
                    raise RuntimeError(f"cannot import {entry_path}")
                module = importlib.util.module_from_spec(spec)
                sys.modules[module_name] = module
                spec.loader.exec_module(module)
                setup = getattr(module, "setup", None) or getattr(module, "activate", None)
                if not callable(setup):
                    raise RuntimeError("main.py must define setup(ctx) or activate(ctx)")
                setup(ctx)
                info.ctx = ctx
                info.module = module
                info.loaded = True
                self._save_state()
                log(f"loaded {info.id} v{info.manifest.get('version')}")
                if self._startup_fired:
                    self.fire("app:startup", {"mod": info.id, "late": True})
            except Exception as err:
                info.error = f"{err.__class__.__name__}: {err}"
                info.loaded = False
                info.ctx = None
                info.module = None
                log(f"failed to load {info.id}: {traceback.format_exc()}")
                for cleanup in list(ctx._cleanups):
                    try:
                        cleanup()
                    except Exception:
                        log(f"rollback cleanup failed in {info.id}: {traceback.format_exc()}")
                self._remove_routes(ctx)
                sys.modules.pop(module_name, None)

    def _unload(self, info: ModInfo) -> None:
        with self._lock:
            ctx = info.ctx
            if ctx is not None:
                for cleanup in list(ctx._cleanups):
                    try:
                        cleanup()
                    except Exception:
                        log(f"cleanup error in {info.id}: {traceback.format_exc()}")
                self._remove_routes(ctx)
            module_name = f"musicdg_mod_{info.id.replace('-', '_')}"
            sys.modules.pop(module_name, None)
            info.ctx = None
            info.module = None
            info.loaded = False
            info.routes.clear()
            self.invalidate_openapi()
            log(f"unloaded {info.id}")

    def _remove_routes(self, ctx: ModContext) -> None:
        if self.app is None:
            return
        remove_ids = {id(route) for route in ctx._routes}
        if remove_ids:
            self.app.router.routes = [route for route in self.app.router.routes if id(route) not in remove_ids]
        ctx._routes.clear()
        self.invalidate_openapi()

    def reload(self, mod_id: str) -> ModInfo | None:
        info = self.mods.get(mod_id)
        if info is None:
            return None
        self._unload(info)
        if info.enabled:
            self._load(info)
        return info

    def set_enabled(self, mod_id: str, enabled: bool) -> ModInfo | None:
        info = self.mods.get(mod_id)
        if info is None:
            return None
        self.state.setdefault("enabled", {})[mod_id] = bool(enabled)
        self._save_state()
        info.enabled = bool(enabled)
        if enabled:
            self._load(info)
        else:
            self._unload(info)
        return info

    def install_from_path(self, source_path: str) -> tuple[ModInfo | None, str]:
        """Copy a local mod folder into mods/ and scan it.

        Returns ``(info, "")`` on success or ``(None, reason)`` on failure.
        Intended for local automation; the normal way is dropping a folder in
        ``mods/`` and pressing 扫描.
        """
        import shutil

        try:
            source = Path(source_path).expanduser().resolve()
        except OSError as err:
            return None, f"路径无效：{err}"
        if not source.is_dir():
            return None, "路径不是文件夹"
        manifest_path = source / "mod.json"
        if not manifest_path.is_file():
            return None, "文件夹中没有 mod.json"
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception as err:
            return None, f"mod.json 解析失败：{err}"
        mod_id = str(manifest.get("id") or "")
        if not MOD_ID_RE.match(mod_id):
            return None, "mod.json 中的 id 无效"
        if mod_id != source.name:
            return None, "id 必须与文件夹名一致"
        destination = MODS_DIR / mod_id
        if destination.exists():
            return None, f"Mod「{mod_id}」已经存在"
        try:
            shutil.copytree(source, destination)
        except Exception as err:
            return None, f"复制失败：{err}"
        self.scan(load=True)
        info = self.mods.get(mod_id)
        if info is None:
            return None, "安装后扫描失败"
        log(f"installed {mod_id} from {source}")
        return info, ""

    # -- hooks ------------------------------------------------------------
    def fire(self, event: str, payload: dict[str, Any] | None = None) -> list[Any]:
        payload = payload or {}
        handlers: list[tuple[ModInfo, Callable[[dict[str, Any]], Any]]] = []
        with self._lock:
            for info in self.mods.values():
                if not info.loaded or info.ctx is None:
                    continue
                for handler in info.ctx._handlers.get(event, []):
                    handlers.append((info, handler))
        results = []
        for info, handler in handlers:
            try:
                results.append(handler(payload))
            except Exception:
                log(f"hook {event} failed in {info.id}: {traceback.format_exc()}")
        return results

    def startup(self) -> None:
        self._startup_fired = True
        self.fire("app:startup", {"mod": "(all)", "late": False})

    # -- HTTP helpers -----------------------------------------------------
    def list_public(self) -> dict[str, Any]:
        with self._lock:
            items = [info.public() for info in sorted(self.mods.values(), key=lambda i: i.id)]
        return {
            "api_version": API_VERSION,
            "mods_dir": str(MODS_DIR),
            "count": len(items),
            "enabled_count": sum(1 for item in items if item["enabled"]),
            "mods": items,
        }

    def get(self, mod_id: str) -> ModInfo | None:
        return self.mods.get(mod_id)

    def asset(self, mod_id: str, asset_path: str) -> Path | None:
        info = self.mods.get(mod_id)
        if info is None:
            return None
        try:
            target = (info.path / asset_path).resolve()
            mod_root = info.path.resolve()
            if not target.is_relative_to(mod_root) or target == mod_root:
                return None
            if not target.is_file():
                return None
            return target
        except (OSError, ValueError):
            return None

    # -- mod settings (browser-accessible) --------------------------------
    def settings_for(self, mod_id: str) -> dict[str, Any] | None:
        info = self.mods.get(mod_id)
        if info is None:
            return None
        if info.ctx is not None:
            return info.ctx.settings
        path = MOD_DATA_DIR / mod_id / "settings.json"
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return {}

    def update_settings_for(self, mod_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
        info = self.mods.get(mod_id)
        if info is None:
            return None
        if info.ctx is not None:
            return info.ctx.update_settings(patch)
        directory = MOD_DATA_DIR / mod_id
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / "settings.json"
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            data = {}
        data.update(patch)
        path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        return data


manager = ModManager()
