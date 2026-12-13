# MusicDG Mod 开发

完整文档站：[index.html](index.html)。本文件是速查版。

## 目录

```
mods/
└─ my-mod/
   ├─ mod.json       # 必需
   ├─ main.py        # 可选：Python 后端，setup(ctx)
   ├─ client.js      # 可选：前端 ES Module，export default activate(MusicDG, info)
   └─ style.css      # 可选：manifest styles 引用
```

把文件夹放进 `mods/`，在「设置 → Mod 扩展」中扫描并启用。启用状态写入 `data/mods_state.json`。

## mod.json

```json
{
  "id": "my-mod",
  "name": "我的 Mod",
  "version": "1.0.0",
  "api_version": 1,
  "description": "说明",
  "author": "you",
  "homepage": "https://example.com",
  "backend": "main.py",
  "frontend": "client.js",
  "styles": ["style.css"],
  "permissions": ["ui.window", "api.routes", "storage"],
  "default_enabled": false,
  "example": false
}
```

`id` 必须与文件夹名一致。

## 后端：main.py

```python
def setup(ctx):
    @ctx.get("/hello")
    def hello():
        return {"ok": True}

    @ctx.post("/save")
    def save():
        ctx.set_setting("last", 123)
        ctx.publish("saved", {"last": 123})
        return {"ok": True}

    def on_song(payload):
        ctx.log(payload["song"]["title"])

    ctx.on("search:song", on_song)
    ctx.cleanup(lambda: ctx.log("bye"))
```

### ctx

| 成员 | 说明 |
| --- | --- |
| `ctx.mod_id` / `ctx.manifest` | 当前 Mod 信息 |
| `ctx.port` / `ctx.base_url` | 实际监听端口与完整 Base URL（端口被占用时不是 8899） |
| `ctx.app` | FastAPI 实例（可加中间件/全局路由） |
| `ctx.data_dir` | `data/mod_data/<id>/` 持久目录 |
| `ctx.get/post/put/delete(path)` | 注册 `/api/mods/<id><path>` |
| `ctx.route(path, methods)` | 通用路由 |
| `ctx.on(event, fn)` | 订阅后端 Hook |
| `ctx.add_music_source(key, label, search, ...)` | 向来源列表注册自定义音乐源 |
| `ctx.publish(type, data)` | SSE 推送浏览器 |
| `ctx.settings` / `get_setting` / `set_setting` / `update_settings` | Mod 设置 |
| `ctx.cleanup(fn)` | 停用/重载清理 |
| `ctx.log(msg)` | 写 `data/logs/mods.log` |

### Hook

`app:startup`、`search:start`、`search:song`、`search:source`、`search:done`、
`download:created`、`download:completed`、`download:error`、`favorite:add`、`favorite:remove`、
`history:add`、`playlist:add`、`settings:update`。

## 自定义音源

后端 Mod 可以把新音源写进 MusicDG 的来源列表，搜索、看门狗、播放代理和下载会自动适配：

```python
def setup(ctx):
    def search(query, size=5, timeout=25):
        # 返回 dict 列表或生成器，至少包含 title 与 download_url
        return [{
            "title": "晴天",
            "singers": "周杰伦",
            "album": "叶惠美",
            "duration_s": 269,
            "cover_url": "https://.../cover.jpg",
            "download_url": "https://.../track.m4a",
            "ext": "m4a",
            "protocol": "HTTP",
            "identifier": "my-source-123",
            "headers": {"User-Agent": "..."},   # 可选，代理请求用
        }]

    ctx.add_music_source(
        "ModMySource", "我的音源", search,
        description="来自 Mod 的音源",
        group="mods",
        priority=99,
        default_enabled=False,
    )
```

启用 Mod 后，新音源会出现在「来源筛选 → Mod 音源」，前端会自动加入已启用来源并保存。
停用 Mod 时音源及其结果会自动移除。搜索函数必须自行处理超时（`timeout` 秒）；MusicDG 仍会套一层看门狗。

完整可运行示例：`mods/itunes-preview-source/main.py`。

## 前端：client.js

```js
export default async function activate(MusicDG, info) {
  const viewId = MusicDG.ui.addView({
    id: "panel",
    title: "我的页面",
    mount(container) {
      container.innerHTML = `<div>Hello </div>`;
    },
    unmount() {},
  });

  MusicDG.ui.addSidebarItem({
    id: "panel-nav",
    label: "我的页面",
    icon: "sparkles",
    view: viewId,
  });

  const stop = MusicDG.mod.on("saved", (data) => console.log(data));
  await MusicDG.mod.settings.set("enabled", true);

  return () => stop();
}
```

### MusicDG

| 命名空间 | 能力 |
| --- | --- |
| `state` | 全局状态（可直接读写） |
| `api` | 所有 HTTP API 封装 |
| `player` | 播放/暂停/切歌/seek/音量/队列 |
| `ui` | 窗口、页面、侧栏、设置卡片、播放器按钮、右键菜单、样式、Toast、Modal |
| `events` | `on` / `emit` 应用事件 |
| `router` | `navigate({view,id})` |
| `runtime` | `port`、`baseUrl`（实际端口，不一定是 8899） |
| `mod` | `id`、`manifest`、`settings`、`on(type,cb)`、`publish(type,data)` |

### createWindow 与系统级悬浮窗

```js
// 页面内浮动面板（仍受浏览器窗口边界限制）
const win = MusicDG.ui.createWindow({ title: "面板", width: 360, height: 220, content: "<div>Hello</div>" });

// 真正的系统级置顶窗口：Document Picture-in-Picture（Chrome/Edge 116+）
const floating = await MusicDG.ui.openFloatingWindow({
  title: "悬浮播放器",
  width: 340,
  height: 190,
  render(body, controller) {
    body.innerHTML = "<div>跨应用置顶显示</div>";
  },
  onClose() {},
});
// floating.kind: "pip" | "popup"；不支持 PiP 时自动回退为独立浏览器弹窗
// floating.close / focus / setTitle / body / window
```

`openFloatingWindow` 必须在用户手势（点击）中调用。PiP 窗口会置于其他应用之上，关闭主页面时由浏览器回收。
页面内布局扩展请用 `createWindow`，需要真正悬浮请用 `openFloatingWindow`。

### 常用 UI 方法

`addView`、`addSidebarItem`、`addSettingsSection`、`addPlayerButton`、`addContextMenuItem`、
`addStyle`、`toast`、`openModal`、`confirm`、`icon`、`escapeHtml`、`formatTime`。

## 安全

Mod 是**高权限本地代码**：Python 与 MusicDG 同进程，JavaScript 与页面共享 DOM。只启用你信任的 Mod。
`permissions` 只是展示标签，不做强制限制；但包含后端代码或高危权限的 Mod 会被标记为**高风险**，
启用前必须通过设置页的审查弹窗（展示权限、文件清单、SHA-256），服务端也会拒绝未带 `confirm: true` 的启用请求。

## 示例

- `mods/aurora-theme`：样式 + 设置卡片
- `mods/listen-stats`：Python Hook + 路由 + 前端页面 + 实时推送
- `mods/floating-lyrics`：系统级 PiP 悬浮播放器窗口
- `mods/itunes-preview-source`：向来源列表注册自定义音乐源
