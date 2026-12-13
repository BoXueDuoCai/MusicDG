# MusicDG · 聚合音乐播放器

> 作者：**MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash**
> 
> 许可证：**PolyForm Noncommercial 1.0.0**（源码可见、仅限非商业使用）
> 
> 基于开源项目 [musicdl](https://github.com/CharlesPikachu/musicdl) 构建的现代化聚合音乐软件。
> 
> **永久免费 · 无会员 · 无广告 · 无登录**，搜索到的歌曲可以直接播放，也可以下载到本地。

MusicDG 把 musicdl 支持的 57 个音乐源聚合成一个界面：一次搜索，各音源并发解析，结果**逐条流式浮现**；点开即播，拖动进度条即时定位；下载实时显示 MB、速度与剩余时间。

![搜索页](docs/screenshot-search.png)

## 🖥 桌面客户端（推荐）

MusicDG 现在提供真正的桌面客户端窗口：启动本地服务后，用 Edge/Chrome 的**应用模式**打开界面——没有地址栏、标签页、书签栏，拥有独立的任务栏窗口和独立配置，看起来和原生音乐软件一致。

```bat
双击「启动 MusicDG 客户端.bat」
```

也可以手动启动：

```bat
python client.py
```

客户端特性：

- 自动选择空闲端口并启动本地服务；
- 如果 MusicDG 已经在运行，直接复用，不重复启动；
- 使用独立的浏览器配置目录（`data/client-profile`），不干扰日常浏览器；
- 关闭窗口时自动停止本次启动的后端；
- 没有控制台窗口（日志写入 `data/logs/client.log`），启动失败会弹出提示框。

另一种客户端形态是 **PWA**：在 Edge / Chrome 中打开页面，地址栏右侧会出现「安装」图标，或在「设置 → 桌面客户端 → 安装为桌面应用」中一键安装，生成开始菜单和桌面快捷方式。

> 客户端、PWA 与网页版共用同一个本地服务和数据目录，收藏、歌单、下载记录完全同步。

## 📸 界面预览

| 搜索 | 结果 |
| --- | --- |
| ![搜索](docs/screenshot-search.png) | ![结果](docs/screenshot-results.png) |

| 沉浸式播放 / 歌词 | 下载管理 |
| --- | --- |
| ![正在播放](docs/screenshot-nowplaying.png) | ![下载](docs/screenshot-downloads.png) |

| 来源筛选 | 浅色主题 |
| --- | --- |
| ![来源](docs/screenshot-sources.png) | ![浅色](docs/screenshot-light.png) |

---

## ✨ 功能

| 模块 | 说明 |
| --- | --- |
| 流式搜索 | 后端驱动 musicdl 的 `_search`，监听其内部结果列表；每解析出一首立即通过 SSE 推送到前端 |
| 多源并发 | 每个音源独立线程，互不阻塞；快的源先出结果 |
| 看门狗超时 | 任一音源超过阈值仍未结束即标记超时，不影响其他音源与整体界面 |
| 来源筛选 | 57 个音源按分类多选，第三方下载站默认关闭；支持搜索、全选、清空、恢复默认 |
| 优先级排序 | Apple Music → 网易云 → 酷狗 → QQ 音乐固定优先，其余按到达顺序；可切换音质/时长排序 |
| 合并同曲 | 自动合并不同音源中的同一首歌，显示来源数量，可一键切换最佳音源 |
| 即点即放 | 播放走后端代理，完整支持 HTTP Range，无需下载整首即可拖动进度 |
| 实时下载 | 分块下载、断点续传、实时速度/进度/剩余时间、取消/重试/打开文件位置 |
| 歌词 | 自动加载 LRC，逐行高亮、点击跳转；全屏沉浸式「正在播放」页 |
| 音乐库 | 收藏、歌单（新建/重命名/删除/增删歌曲）、最近播放（自动去重）、播放队列 |
| 播放器 | 列表循环 / 单曲循环 / 随机、上一首/下一首、音量、静音、MediaSession 系统媒体键 |
| 界面 | 深色 / 浅色主题、响应式布局、键盘快捷键、右键菜单、Toast 提示 |
| Mod 扩展 | 后端 Python Mod（路由/Hook/存储/SSE/**自定义音源**）+ 前端 JS Mod（窗口/页面/侧栏/播放器/菜单），支持热启用、停用、重载；高风险 Mod 有审查与确认弹窗 |
| 桌面客户端 | `client.py` + Edge/Chrome 应用窗口；另支持 PWA 安装到开始菜单/桌面；Mod 可用系统级画中画悬浮窗 |
| 数据 | 本地 SQLite 持久化，全部数据只保存在本机 |

## 🧩 扩展与 API

MusicDG 提供完整的 Mod（插件）系统和 HTTP API：

- **Mod 目录**：把文件夹放进 `mods/`，在「设置 → Mod 扩展」中扫描、启用、停用或重载，无需重启。
- **后端 Mod**：`main.py` 中 `setup(ctx)`，可注册 `/api/mods/<id>/...` 路由、监听搜索/下载/收藏等 Hook、读写 Mod 私有设置、向浏览器推送 SSE，**注册自定义音乐源并出现在来源列表**。
- **前端 Mod**：`client.js` 中 `activate(MusicDG, info)`，拥有完整 DOM/JS 权限，可注入 CSS、添加页面与侧栏入口、创建可拖动窗口或**系统级置顶悬浮窗**、控制播放器、追加右键菜单和播放器按钮。
- **安全审查**：Mod 会在设置页显示风险等级；包含 Python 后端代码或高危权限的 Mod 默认标记为「高风险」，启用时必须阅读权限、文件清单与 SHA-256，并勾选确认，服务端同样会拒绝未确认的启用请求。
- **HTTP API**：搜索 SSE、音频 Range 代理、下载、收藏、歌单、历史、Mod 管理全部提供 REST 接口；启动后访问 `/api/docs` 使用 Swagger UI。
- **文档站**：[docs/dev/index.html](docs/dev/index.html)（可部署到 GitHub Pages），速查版 [MODS.md](docs/dev/MODS.md) 与 [API.md](docs/dev/API.md)。

示例 Mod 位于 `mods/`：

| 示例 | 类型 | 演示内容 |
| --- | --- | --- |
| `aurora-theme` | 前端 | 注入极光样式、设置卡片、持久化设置 |
| `listen-stats` | 全栈 | Python Hook、Mod 路由、侧栏统计页面、SSE 实时刷新 |
| `floating-lyrics` | 窗口 | 系统级置顶悬浮播放器（Document Picture-in-Picture）、播放器按钮 |
| `itunes-preview-source` | 音源 | 向来源列表注册 iTunes Search 试听音源，演示 `ctx.add_music_source` |

> Mod 是高权限本地代码：Python 与 MusicDG 同进程，JavaScript 与页面共享 DOM。只启用你信任的 Mod。

## 🚀 快速开始

### 环境要求

- Python **3.10+**
- Windows / macOS / Linux
- 可选：`ffmpeg`（用于 HLS 流媒体转码与标签处理，普通 HTTP 音源不需要）

### Windows

```bat
双击「启动 MusicDG 客户端.bat」     :: 客户端窗口（推荐）
双击「启动 MusicDG.bat」            :: 网页版，自动打开默认浏览器
```

或手动：

```bat
python -m pip install -r requirements.txt
python client.py        :: 客户端窗口
python app.py           :: 网页版
```

### macOS / Linux

```bash
python3 -m pip install -r requirements.txt
python3 client.py       # 客户端窗口（需要 Chrome / Chromium / Edge）
python3 app.py          # 网页版
```

网页版启动后浏览器会自动打开 <http://127.0.0.1:8899>。可用参数：

```bash
python app.py --port 9000 --no-browser
python client.py --port 9000 --browser "C:\Path\To\msedge.exe"
```

API 调试：启动后访问 <http://127.0.0.1:8899/api/docs>。若 8899 被占用，实际端口以启动窗口/`GET /api/port` 为准。
开发文档：启动后访问 <http://127.0.0.1:8899/docs/dev/index.html>，或直接打开 [docs/dev/index.html](docs/dev/index.html)。

### 依赖

`fastapi`、`uvicorn`、`musicdl==2.14.2`、`requests`。musicdl 会自动带上 mutagen、rich、fake-useragent 等依赖。客户端不需要 Electron/Tauri，直接复用系统已安装的 Edge 或 Chrome。

启动时会先显示一个动画启动窗口（Python Tkinter，自动关闭）；后端改为在后台线程加载，浏览器/客户端窗口只会在 `/api/health` 就绪后打开，不再出现“打开就是连接失败”。端口被占用时自动顺延，实际端口可通过 `GET /api/port`、`GET /api/health` 或 `MusicDG.runtime.port` 获取。

## 🎧 使用说明

1. **搜索**：顶部或首页输入关键词，回车。结果会随解析逐条出现，顶部状态条显示每个音源的进度。
2. **筛选来源**：点击首页/侧栏的「来源筛选」，按分类勾选；第三方下载站默认不启用。
3. **播放**：单击任意结果即播；底部播放器可拖动进度、切歌、调节音量；点击封面进入沉浸式歌词页。
4. **下载**：结果行右侧的下载按钮，或右键菜单；「下载管理」实时查看速度与进度。
5. **收藏 / 歌单**：结果行的爱心收藏；「+」加入歌单；右键菜单还有「下一首播放」等操作。
6. **快捷键**：

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl / Cmd + K` | 聚焦搜索框 |
| `Space` | 播放 / 暂停 |
| `← / →` | 后退 / 前进 5 秒 |
| `↑ / ↓` | 音量 ±5% |
| `M` | 静音 |
| `L` | 打开 / 关闭歌词页 |
| `Q` | 播放队列 |
| `F` | 收藏当前歌曲 |
| `D` | 下载当前歌曲 |
| `Esc` | 关闭弹层 / 歌词页 / 队列 |

## 🏗️ 架构

```
MusicDG/
├─ client.py                # 桌面客户端启动器（独立窗口 + 后端进程）
├─ app.py                   # 网页版启动器（选端口、开浏览器、跑 uvicorn）
├─ 启动 MusicDG 客户端.bat    # 双击启动客户端
├─ 启动 MusicDG.bat          # 双击启动网页版
├─ backend/
│  ├─ config.py             # 路径、默认设置、musicdl 日志目录重定向
│  ├─ sources.py            # 57 个音源目录 + 客户端工厂（带缓存）
│  ├─ search.py             # SSE 流式搜索：多源线程 + 逐条 drain + 看门狗
│  ├─ audio.py              # 可续传 Range 代理、连接池、封面缓存、HLS 转码
│  ├─ downloads.py          # 分块下载、断线续传、实时速度/ETA、标签写入
│  ├─ store.py              # 歌曲直链缓存 + SQLite（收藏/歌单/历史/设置）
│  └─ api.py                # FastAPI 路由与静态资源
├─ frontend/                # 无构建步骤的原生 ES Module 前端
│  ├─ index.html
│  ├─ manifest.webmanifest  # PWA 清单
│  ├─ sw.js                 # 离线壳 Service Worker
│  └─ assets/{css,js,icons}
├─ mods/                    # Mod 目录（支持热启停/重载）
│  ├─ aurora-theme/         #   前端示例
│  ├─ listen-stats/         #   全栈示例
│  ├─ floating-lyrics/      #   系统级悬浮窗示例
│  └─ itunes-preview-source/#   自定义音源示例
├─ docs/
│  ├─ dev/                  # Mod/API 开发文档站（GitHub Pages 用 /docs）
│  └─ screenshot-*.png
├─ data/                    # 运行期数据（数据库/日志/封面缓存），自动生成
├─ downloads/               # 默认下载目录，可在设置中修改
└─ requirements.txt
```

### 为什么搜索要这样实现？

musicdl 的 `search()` 会等所有音源、所有结果都解析完才返回，而每条结果都要经过多次网络往返解析真实直链，因此同步等待会卡十秒以上。MusicDG 不调用阻塞的 `search()`，而是：

1. 调用 `_constructsearchurls()` 自己拿到搜索 URL；
2. 为每个 URL 起线程调用 musicdl 的 `_search(...)`，并把一个空 `song_infos` 列表传进去；
3. 轮询这些列表，检测到新对象就过滤、去重、注册直链并推送 SSE；
4. 每个音源有独立截止时间，超时即标记 `timeout` 并结束该源的等待。

这样用户看到的是「一条一条冒出来」的结果，而不是整页转圈。

### 播放代理

`GET /api/audio/{song_id}` 会带上该音源需要的 Referer/UA/Cookie 去请求上游，并转发 `Range`：

- 返回 `206 Partial Content` 和正确的 `Content-Range`，浏览器可以边下边播、随意拖动；
- **不再转发上游 `Content-Length`**，改用分块传输。这是为了修复 uvicorn 的 `Response content shorter than Content-Length` 崩溃：如果 CDN 中途断流，短读只会变成流结束，不会让 ASGI 层抛异常；
- 上游断流时，代理会用 `Range: bytes=N-` 自动重连续传（最多 3 次），并用 `raw.read1()` 保留断点前的数据；
- 下载和播放共用 32 路连接池（`pool_block=True`），不会再出现 `Connection pool is full, discarding connection` 导致传输被掐断。

HLS（`.m3u8`）音源会先用 ffmpeg 转成 m4a 缓存到 `data/hls_cache/`，前端显示准备进度。

### 下载

`POST /api/downloads` 创建后台任务，按 256 KB 分块写入 `.part` 文件；若已有 `.part` 则用 `Range` 断点续传。前端每秒轮询任务状态，展示已下载 MB、总大小、实时速度与 ETA。连接中断时最多自动续传 4 次；完成后写入 `.lrc`，并尝试用 mutagen 写入标签与封面。

「下载管理 → 扫描下载目录」会把下载文件夹里已有的音频重新索引进列表（重装、换机器或误删数据后可用），不会删除或修改原文件。

## 🩹 本次修复

针对反馈的 `RuntimeError: Response content shorter than Content-Length` 与 `Connection pool is full`：

1. 音频代理不再输出 `Content-Length`，改用 chunked 传输；短读不再触发 uvicorn 的响应长度校验。
2. 音频流支持断线自动续传：记录已发送字节数，用 `Range` 从断点继续，最多重试 3 次。
3. `raw.read1()` 读取上游，避免 `iter_content` 在断流时把最后一个不完整分块丢掉。
4. 本地 HTTP 连接池从默认 10 提升到 32，并设置 `pool_block=True`，请求排队而不是丢弃连接。
5. 下载任务增加断线续传和最多 4 次自动重试，不再把不完整文件标记为「已完成」。
6. 新增桌面客户端启动器、PWA 安装、独立的客户端窗口配置。
7. 搜索客户端构造去掉 fake-useragent 的重复解析，并把音源按优先级分批启动；39 个默认音源下首条结果从三十多秒降到约 2 秒。

## ⚠️ 音源可用性说明

musicdl 的音源依赖各平台公开接口，可用性会随时间、地区、网络环境变化。当前版本实测：

- **稳定可用**：咪咕、波点、酷我、QQ、网易云（较慢）、哔哩哔哩、5SING、街声、煎饼搜，以及荔枝/蜻蜓/喜马拉雅等音频源。
- **仅试听**：Apple Music 在未配置 `media-user-token` 时只返回约 30 秒预览片段（界面会标记「试听」）。
- **可能无结果**：酷狗的第三方解析通道近期大面积失效，通常会以「超时」结束；Spotify / TIDAL / Qobuz / Deezer 等国际平台需要账号 Cookie 或 Token。
- **默认关闭**：`Unofficial Download Sites / Scrapers` 分类下的 18 个第三方下载站，可在「来源筛选」中手动开启。

如果某个源长期不可用，在「来源筛选」中关掉它即可，不影响其他音源。

## 🔒 隐私与版权

- 所有数据（收藏、歌单、历史、设置）只保存在本机 `data/musicdg.db`。
- 没有账号体系、没有会员、没有广告、没有任何遥测。
- 本项目仅聚合法公开可访问的搜索接口，供个人学习与试听使用。**请尊重版权，支持正版音乐；下载内容请勿用于商业传播。**

## 🧰 常见问题

**Q：启动后页面空白 / 提示无法连接服务？**
确认终端窗口仍在运行，访问 <http://127.0.0.1:8899/api/health> 应返回 JSON。端口被占用时程序会自动顺延，终端会打印实际地址。

**Q：双击客户端没反应 / 没有窗口？**
查看 `data/logs/client.log`；确认系统有 Edge 或 Chrome。也可以用 `python client.py --keep-console` 前台启动查看报错。

**Q：终端出现 `Response content shorter than Content-Length`？**
这是旧版音频代理的已知问题，已修复。请确认退出旧进程后重新启动；新版会改用 chunked 传输并自动续传。相关日志里如果仍有旧记录，以启动时间在修复之后的为准。

**Q：出现 `Connection pool is full, discarding connection`？**
新版把本地连接池提升到 32 并开启排队；如仍出现，通常是 musicdl 内部搜索会话的独立连接池，可在来源筛选中减少并发音源数量。

**Q：播放没有声音？**
先点击一次播放按钮（浏览器自动播放策略要求用户手势）；检查系统音量和播放器音量；部分音源直链有时效，重新搜索即可。

**Q：下载失败？**
直链通常有有效期。在下载管理中点击「重试」；若仍失败，重新搜索后再次下载。部分源需要 Cookie，musicdl 客户端未配置时会失败。

**Q：想换下载目录？**
设置 → 下载 → 下载目录，填入绝对路径后点「应用」。

**Q：日志在哪里？**
`data/logs/musicdl.log`（音源解析）与 `data/logs/client.log`（客户端启动）。

## 📄 License / 许可证

**MusicDG is source-available, not open source.**

Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.

MusicDG 使用 **[PolyForm Noncommercial License 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0)**：

- ✅ 个人学习、研究、实验、私人娱乐、业余项目、宗教用途等**非商业用途**可以使用、修改、分发。
- ✅ 慈善组织、教育机构、公共研究机构、公共安全/卫生组织、环保组织、政府机构可以非商业使用。
- ❌ **不允许任何商业用途**；不提供商业授权。
- 📌 分发或修改后分发时，必须附带 `LICENSE`、`NOTICE` 中的 `Required Notice` 行、`THIRD_PARTY_NOTICES.md` 和 `licenses/musicdl-LICENSE.txt`。
- ⚠️ 软件按“现状”提供，不附带任何担保；作者不对使用产生的损害负责。

**这和“开源”不同**：源码可以查看、学习和非商业修改，但不授予商业使用权。没有许可证能物理阻止复制；上述条款 + Required Notice 用于提供法律依据和维权基础。如需进一步保护，建议咨询律师并考虑软件著作权登记。

第三方组件：

- [musicdl](https://github.com/CharlesPikachu/musicdl) — Copyright (c) 2018–2026 CharlesPikachu，同样使用 PolyForm Noncommercial 1.0.0；完整文本见 [licenses/musicdl-LICENSE.txt](licenses/musicdl-LICENSE.txt)。
- 其他依赖见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

作者与贡献者：[AUTHORS.md](AUTHORS.md)。本项目仅用于学习交流；请尊重版权，支持正版音乐，下载内容请勿用于商业传播。
