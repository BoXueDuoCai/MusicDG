"""Listen stats mod — demonstrates backend routes, hooks and realtime events."""

import json
import threading


def setup(ctx):
    path = ctx.data_dir / "stats.json"
    lock = threading.Lock()

    def load():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            data = {}
        data.setdefault("total", 0)
        data.setdefault("songs", {})
        return data

    stats = load()

    def save():
        path.write_text(json.dumps(stats, ensure_ascii=False, indent=2), encoding="utf-8")

    def snapshot():
        top = sorted(stats["songs"].values(), key=lambda item: item.get("count", 0), reverse=True)[:12]
        return {"total": stats["total"], "unique": len(stats["songs"]), "top": top}

    def on_history(payload):
        song = payload.get("song") or {}
        key = str(song.get("id") or f"{song.get('source')}:{song.get('title')}")
        with lock:
            entry = stats["songs"].setdefault(
                key,
                {
                    "title": song.get("title") or "未知歌曲",
                    "singers": song.get("singers") or "",
                    "source": song.get("source_label") or song.get("source") or "",
                    "cover": song.get("cover") or "",
                    "count": 0,
                    "last": 0,
                },
            )
            entry["count"] += 1
            entry["last"] = int(__import__("time").time())
            stats["total"] += 1
            save()
            data = snapshot()
        ctx.publish("updated", data)

    def on_favorite(payload):
        song = payload.get("song") or {}
        with lock:
            stats.setdefault("favorites", {})
            stats["favorites"][str(song.get("id"))] = {
                "title": song.get("title"),
                "singers": song.get("singers"),
                "at": int(__import__("time").time()),
            }
            save()

    ctx.on("history:add", on_history)
    ctx.on("favorite:add", on_favorite)

    @ctx.get("/summary")
    def summary():
        with lock:
            data = snapshot()
            data["favorites"] = len(stats.get("favorites", {}))
            return data

    @ctx.post("/reset")
    def reset():
        with lock:
            stats["total"] = 0
            stats["songs"] = {}
            stats["favorites"] = {}
            save()
        ctx.publish("updated", {"total": 0, "unique": 0, "top": []})
        return {"ok": True}

    ctx.log("listen-stats ready")
