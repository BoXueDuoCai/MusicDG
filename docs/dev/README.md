# MusicDG Mod 与 API 开发文档

MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash。
Licensed under PolyForm Noncommercial 1.0.0（源码可见、仅限非商业使用）。

完整、可部署的文档站在 [`docs/dev/index.html`](index.html)（GitHub Pages 选择 `/docs` 目录后访问 `.../dev/`）。

## 快速入口

- [Mod 系统与 `mod.json`](index.html#mod-intro)
- [后端 Python Mod API](index.html#mod-backend)
- [前端 `MusicDG` JavaScript API](index.html#mod-frontend)
- [HTTP API 总览](index.html#http-api)
- [部署到 GitHub Pages](index.html#deploy)

## 最小 Mod

```
mods/hello/
├─ mod.json
└─ client.js
```

```json
{
  "id": "hello",
  "name": "你好 Mod",
  "version": "1.0.0",
  "api_version": 1,
  "frontend": "client.js",
  "default_enabled": false
}
```

```js
export default function activate(MusicDG, info) {
  MusicDG.ui.toast("你好 Mod 已加载");
  return () => console.log("bye");
}
```

在「设置 → Mod 扩展」中扫描并启用。

## 最小后端 Mod

```python
# mods/hello-backend/main.py
def setup(ctx):
    @ctx.get("/ping")
    def ping():
        return {"pong": True}

    ctx.on("history:add", lambda payload: ctx.log(payload["song"]["title"]))
```

启用后 `GET /api/mods/hello-backend/ping`。

## HTTP API

启动应用后访问：

- Swagger UI：`http://127.0.0.1:8899/api/docs`
- OpenAPI JSON：`http://127.0.0.1:8899/api/openapi.json`

静态 Pages 没有后端，因此 Swagger 只能在本地运行的应用中使用；文档站中的接口表格可离线阅读。

## 部署文档站到 GitHub Pages

1. 推送整个仓库（不要上传 `data/`、`downloads/`）。
2. 仓库 Settings → Pages。
3. Source: Deploy from a branch；Branch: `main`；Folder: `/docs`。
4. 访问 `https://<用户名>.github.io/<仓库名>/dev/`。

`docs/.nojekyll` 已包含。
