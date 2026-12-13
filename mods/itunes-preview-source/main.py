"""iTunes preview source — demonstrates adding a music source from a mod."""

import requests

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36"


def setup(ctx):
    def search(query, size=5, timeout=25):
        limit = max(1, min(10, int(size or 5)))
        results = []
        for country in ("tw", "hk", "us"):
            try:
                response = requests.get(
                    "https://itunes.apple.com/search",
                    params={"term": query, "media": "music", "limit": limit, "country": country},
                    headers={"User-Agent": UA},
                    timeout=timeout,
                )
                response.raise_for_status()
                results = response.json().get("results", [])
            except Exception as err:
                ctx.log(f"iTunes {country} failed: {err}")
                continue
            if results:
                break
        songs = []
        for item in results:
            preview = item.get("previewUrl")
            if not preview:
                continue
            cover = (item.get("artworkUrl100") or "").replace("100x100bb", "600x600bb")
            duration_s = int((item.get("trackTimeMillis") or 0) / 1000)
            songs.append(
                {
                    "title": item.get("trackName") or item.get("collectionName") or "未知歌曲",
                    "singers": item.get("artistName") or "",
                    "album": item.get("collectionName") or "",
                    "duration_s": duration_s,
                    "cover_url": cover or None,
                    "download_url": preview,
                    "ext": "m4a",
                    "protocol": "HTTP",
                    "identifier": f"itunes-{item.get('trackId') or preview}",
                    "headers": {"User-Agent": UA},
                    "preview": True,
                }
            )
        return songs

    ctx.add_music_source(
        "ModITunesPreview",
        "iTunes 试听",
        search,
        description="iTunes Search API（30 秒试听片段）",
        group="mods",
        priority=99,
        default_enabled=False,
    )
    ctx.log("iTunes preview source registered")
