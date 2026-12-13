# MusicDG HTTP API（v1）

Base URL: `http://127.0.0.1:8899`（默认监听本机，无鉴权）
在线调试：启动应用后访问 `/api/docs`（Swagger UI），OpenAPI JSON：`/api/openapi.json`。

> 静态 GitHub Pages 上没有后端，Swagger 仅本地可用。完整说明和请求示例见 [index.html](index.html#http-api)。

## 通用约定

- 请求/响应：UTF-8 JSON。
- 错误：`{ "detail": "错误说明", "code": "machine_code" }`。
- 时间：Unix 秒（浮点）。
- 歌曲 DTO 至少包含：`id, source, source_label, title, singers, album, ext, duration, duration_s, file_size_bytes, quality, cover, protocol, rank, preview, identifier, playable`。

## 核心接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查（含 port / base_url） |
| GET | `/api/port` | 实际端口与 Base URL |
| GET | `/api/sources` | 音源目录、分组、默认启用、优先级 |
| GET/PUT | `/api/settings` | 读取 / 更新设置 |
| GET | `/api/stats` | 音乐库统计 |
| POST | `/api/search` | 创建搜索会话 |
| SSE | `/api/search/{id}/events` | 结果流 + 音源状态 |
| POST | `/api/search/{id}/cancel` | 取消搜索 |
| GET | `/api/search/{id}/snapshot` | 已产生的全部事件（调试） |
| GET | `/api/song/{id}` | 歌曲 DTO |
| POST | `/api/songs/ensure` | 直链过期后重新解析 |
| GET/HEAD | `/api/audio/{id}` | 音频代理，支持 Range |
| GET | `/api/hls/{id}/status` | HLS 转码进度 |
| GET | `/api/lyric/{id}` | 歌词文本（204 = 无） |
| GET | `/api/image?u=` | 封面代理/缓存 |

## 搜索请求

```json
{
  "query": "周杰伦",
  "sources": ["MiguMusicClient", "QQMusicClient"],
  "size": 5,
  "timeout": 35
}
```

返回：

```json
{ "search_id": "a1b2c3d4e5f6", "query": "周杰伦", "sources": ["..."], "size": 5, "timeout": 35, "recent": ["周杰伦"] }
```

SSE 事件类型：`meta`、`source`、`song`、`notice`、`done`。
每个事件带 `id`，支持浏览器 `Last-Event-ID` 断线续传；`?after=<seq>` 可从指定序号开始。

```text
event: song
data: {"song": {"id":"...","source":"MiguMusicClient","title":"晴天","singers":"周杰伦","duration":"00:04:29","duration_s":269,"quality":"320K","protocol":"HTTP","preview":false}}
```

## 音频代理

```http
GET /api/audio/{song_id}
Range: bytes=0-999
→ 206 Partial Content
Content-Range: bytes 0-999/55397039
Transfer-Encoding: chunked
```

- 不输出 `Content-Length`，避免 CDN 断流导致 ASGI 响应长度异常。
- 上游断流时自动用 Range 续传（最多 3 次）。
- `HEAD` 保留 `Content-Length` 和 `Accept-Ranges`。
- 直接把 `/api/audio/{id}` 赋给 `<audio>` 即可。

## 下载

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/downloads` | 任务列表 + 下载目录 |
| POST | `/api/downloads` | `{ "song": DTO }` 创建 |
| POST | `/api/downloads/{id}/cancel` | 取消 |
| POST | `/api/downloads/{id}/retry` | 重试 |
| DELETE | `/api/downloads/{id}` | 移除记录（不删文件） |
| POST | `/api/downloads/{id}/reveal` | 在文件管理器定位 |
| POST | `/api/downloads/scan` | 扫描下载目录，索引已有音频 |
| POST | `/api/open-download-dir` | 打开下载目录 |

## 收藏 / 歌单 / 历史

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/favorites` | `{items}` |
| POST | `/api/favorites` | `{song}` 添加 |
| DELETE | `/api/favorites/{id}` | 删除 |
| GET | `/api/playlists` | `{items}` |
| POST | `/api/playlists` | `{name}` 新建 |
| PATCH | `/api/playlists/{id}` | `{name}` 重命名 |
| DELETE | `/api/playlists/{id}` | 删除 |
| GET | `/api/playlists/{id}` | `{playlist, items}` |
| POST | `/api/playlists/{id}/items` | `{song}` 加歌 |
| DELETE | `/api/playlists/{id}/items/{songId}` | 移歌 |
| GET | `/api/history` | `{items}`（按歌曲去重） |
| POST | `/api/history` | `{song}` 记录播放 |
| DELETE | `/api/history` | 清空 |

## Mod 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/mods` | 清单 / 状态 / 错误 / 前端 URL |
| POST | `/api/mods/scan` | 重新扫描 |
| POST | `/api/mods/install` | 从本机文件夹安装：`{"path":"D:\\my-mod"}` |
| POST | `/api/mods/reload-all` | 重载全部后端 Mod |
| POST | `/api/mods/{id}/enable` | `{enabled: true}`；高风险 Mod 需 `confirm: true` |
| GET | `/api/mods/{id}/review` | 风险等级、权限、文件清单、SHA-256 |
| POST | `/api/mods/{id}/reload` | 重载单个 |
| GET/PUT | `/api/mods/{id}/settings` | Mod 持久化设置 |
| POST | `/api/mods/{id}/publish` | `{type,data}` 实时广播 |
| SSE | `/api/mods/events` | 所有 Mod 推送 |
| POST | `/api/mods/open-dir` | 打开 mods 目录 |
| GET | `/mods/{id}/{file}` | Mod 静态资源 |
| * | `/api/mods/{id}/...` | Mod 自行注册的路由 |

SSE 消息：

```text
data: {"mod":"listen-stats","type":"updated","data":{"total":42},"at":1797074458.2}
```

高风险 Mod 的启用请求未确认时返回：

```json
{
  "detail": "该 Mod 属于高风险扩展，需要阅读审查信息并确认后才能启用",
  "code": "mod_risk_confirmation_required",
  "risk": "high",
  "reasons": ["包含 Python 后端代码，会在 MusicDG 进程内执行"],
  "review": { "files": [...], "permissions": [...] }
}
```

确认后再次请求：

```json
{ "enabled": true, "confirm": true }
```

Mod 可以通过 `ctx.add_music_source()` 向 `/api/sources` 注册新音源，来源分组为 `mods`，检索接口无变化。

## 状态码

| Code | 含义 |
| --- | --- |
| 400 | 参数错误 |
| 404 | 对象/Mod/会话不存在 |
| 409 | `needs_resolve` 需要重新解析，`hls_preparing` HLS 准备中 |
| 502 | 上游音源不可达 |
