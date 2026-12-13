// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
// Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

// Settings view.

import { api } from "../api.js";
import { sortedSettingsSections } from "../extensions.js";
import {
  getModsInfo,
  openModsDirectory,
  refreshMods,
  reloadAllMods,
  reloadMod,
  scanMods,
  setModEnabled,
} from "../mods.js";
import { emit, on, saveLocal, state } from "../state.js";
import { openSourceManager } from "../sources.js";
import { debounce, escapeHtml, icon, openModal, toast } from "../util.js";

let host = null;
let extensionUnsub = null;
let modsUnsub = null;
const saveSoon = debounce(async (patch, label) => {
  try {
    const settings = await api.updateSettings(patch);
    state.settings = { ...state.settings, ...settings };
    if (label) toast(label, "success", 1400);
  } catch (error) {
    toast(error.message || "保存失败", "error");
  }
}, 350);

export async function mountSettingsView(container) {
  host = container;
  if (extensionUnsub) extensionUnsub();
  if (modsUnsub) modsUnsub();
  extensionUnsub = on("extensions:changed", () => {
    if (host) renderModSettingsSections();
  });
  modsUnsub = on("mods:changed", () => {
    if (host) renderModsCard();
  });
  container.innerHTML = `<section class="view view-settings"><div class="page-head"><div class="page-title"><span class="page-icon">${icon(
    "settings"
  )}</span><div><h1>设置</h1><p>所有功能永久免费，没有会员、没有广告</p></div></div></div><div class="settings-body"><div class="loading-block"><span class="spinner"></span> 正在载入…</div></div></section>`;
  try {
    const settings = await api.settings();
    state.settings = settings;
    render(settings);
  } catch (error) {
    container.querySelector(".settings-body").innerHTML = `<div class="empty-state">${icon(
      "alert"
    )}<h3>载入失败</h3><p>${escapeHtml(error.message || "")}</p></div>`;
  }
}

export function unmountSettingsView() {
  host = null;
  extensionUnsub?.();
  modsUnsub?.();
  extensionUnsub = null;
  modsUnsub = null;
  for (const cleanup of modSectionCleanups.splice(0)) {
    try {
      cleanup();
    } catch {
      /* ignore */
    }
  }
}

function render(settings) {
  const body = host.querySelector(".settings-body");
  body.innerHTML = `
  <section class="settings-card">
    <header>${icon("search")}<div><h2>搜索</h2><p>控制并发搜索的深度与耐心</p></div></header>
    <div class="setting-row">
      <div class="setting-label"><strong>每个音源的结果数</strong><span>最小 1，不设上限（数值越大搜索越慢）</span></div>
      <input class="input input-sm" type="number" min="1" step="1" data-setting="search_size" value="${Number(
        settings.search_size
      ) || 5}">
    </div>
    <div class="setting-row">
      <div class="setting-label"><strong>单音源超时</strong><span>超过该时间未完成解析的音源会被跳过（秒）</span></div>
      <input class="input input-sm" type="number" min="10" max="120" step="5" data-setting="source_timeout" value="${Number(
        settings.source_timeout
      )}">
    </div>
  </section>

  <section class="settings-card">
    <header>${icon("download")}<div><h2>下载</h2><p>分块下载，实时显示速度与进度</p></div></header>
    <div class="setting-row setting-row-stack">
      <div class="setting-label"><strong>下载目录</strong><span>歌曲将保存到此文件夹</span></div>
      <div class="inline-field">
        <input class="input" data-setting="download_dir" value="${escapeHtml(settings.download_dir)}">
        <button class="btn btn-ghost" data-apply-dir>应用</button>
        <button class="btn btn-ghost" data-open-dir>${icon("folder")} 打开</button>
      </div>
    </div>
    <div class="setting-row">
      <div class="setting-label"><strong>同时下载数量</strong><span>最小 1，不设上限（同时进行的下载任务数）</span></div>
      <input class="input input-sm" type="number" min="1" step="1" data-setting="max_concurrent_downloads" value="${Number(
        settings.max_concurrent_downloads
      ) || 3}">
    </div>
    <div class="setting-row">
      <div class="setting-label"><strong>保存歌词文件</strong><span>下载时同时保存 .lrc 歌词</span></div>
      <button class="switch ${settings.save_lyrics ? "is-on" : ""}" data-toggle="save_lyrics" role="switch" aria-checked="${!!settings.save_lyrics}"><i></i></button>
    </div>
    <div class="setting-row">
      <div class="setting-label"><strong>写入歌曲标签</strong><span>尝试将标题、封面、歌词写入音频文件</span></div>
      <button class="switch ${settings.embed_tags ? "is-on" : ""}" data-toggle="embed_tags" role="switch" aria-checked="${!!settings.embed_tags}"><i></i></button>
    </div>
  </section>

  <section class="settings-card">
    <header>${icon("sliders")}<div><h2>来源</h2><p>第三方下载站默认不加载，可按需开启</p></div></header>
    <div class="setting-row">
      <div class="setting-label"><strong>已启用音源</strong><span>当前共 ${state.enabledSources.size} / ${state.catalog.length} 个</span></div>
      <button class="btn btn-ghost" data-manage-sources>${icon("settings")} 管理来源</button>
    </div>
  </section>

  <section class="settings-card">
    <header>${icon("moon")}<div><h2>外观</h2><p>选择界面主题</p></div></header>
    <div class="setting-row">
      <div class="setting-label"><strong>主题</strong><span>深色更适合夜间听歌</span></div>
      <div class="segmented" data-theme-picker>
        <button data-theme="dark" class="${state.settings.theme !== "light" ? "is-active" : ""}">${icon("moon")} 深色</button>
        <button data-theme="light" class="${state.settings.theme === "light" ? "is-active" : ""}">${icon("sun")} 浅色</button>
      </div>
    </div>
  </section>

  <section class="settings-card" data-mod-card>
    <header>${icon("sparkles")}<div><h2>Mod 扩展</h2><p>Mod 可以注入界面、创建独立窗口、控制播放器，并注册自己的后端 API</p></div></header>
    <div class="setting-row">
      <div class="setting-label"><strong>扩展目录</strong><span class="mono" data-mod-dir>mods/</span></div>
      <div class="inline-field">
        <button class="btn btn-ghost btn-sm" data-mod-scan>${icon("refresh")} 扫描</button>
        <button class="btn btn-ghost btn-sm" data-mod-reload-all>${icon("refresh")} 重载全部</button>
        <button class="btn btn-ghost btn-sm" data-mod-open-dir>${icon("folder")} 打开目录</button>
      </div>
    </div>
    <div class="mod-list" data-mod-list><div class="loading-block"><span class="spinner"></span> 正在读取 Mod…</div></div>
    <p class="about-note">Mod 是拥有完整前端与后端权限的本地代码，只启用你信任的 Mod。开发文档见 <a href="/docs/dev/index.html" target="_blank" rel="noreferrer">/docs/dev/</a>。</p>
  </section>

  <div data-mod-settings></div>

  <section class="settings-card" data-client-card>
    <header>${icon("disc")}<div><h2>桌面客户端</h2><p>独立窗口运行，没有地址栏和标签页，像原生音乐软件一样</p></div></header>
    <div class="setting-row">
      <div class="setting-label"><strong>安装为桌面应用</strong><span>由浏览器创建开始菜单 / 桌面快捷方式，独立窗口打开</span></div>
      <button class="btn btn-ghost" data-install-app>${icon("download")} 安装</button>
    </div>
    <div class="setting-row">
      <div class="setting-label"><strong>客户端启动器</strong><span>双击项目目录中的「启动 MusicDG 客户端.bat」即可</span></div>
      <button class="btn btn-ghost" data-client-help>${icon("info")} 查看说明</button>
    </div>
    <div class="setting-row">
      <div class="setting-label"><strong>手动打开独立窗口</strong><span>用 Edge / Chrome 的应用模式加载当前地址</span></div>
      <button class="btn btn-ghost" data-app-window>${icon("external")} 打开</button>
    </div>
  </section>

  <section class="settings-card settings-about">
    <header>${icon("info")}<div><h2>关于 MusicDG</h2><p>基于开源项目 musicdl 构建的聚合音乐播放器</p></div></header>
    <div class="about-grid">
      <div><span>作者</span><strong>@BoXueDuoCai · DeepSeek-v4.1-flash</strong></div>
      <div><span>版本</span><strong>v${escapeHtml(settings.version || "1.0.0")}</strong></div>
      <div><span>许可证</span><strong><a href="/LICENSE" target="_blank" rel="noreferrer">PolyForm Noncommercial 1.0.0</a></strong></div>
      <div><span>musicdl</span><strong>v${escapeHtml(settings.musicdl_version || "2.14.2")}</strong></div>
      <div><span>数据目录</span><strong class="mono">${escapeHtml(settings.data_dir || "")}</strong></div>
      <div><span>收费</span><strong class="good">永久免费 · 无会员</strong></div>
    </div>
    <p class="about-note">源码可见、仅限非商业使用；分发或修改后分发时请保留 Required Notice。详见 <a href="/LICENSE" target="_blank" rel="noreferrer">LICENSE</a> 与 <a href="/NOTICE" target="_blank" rel="noreferrer">NOTICE</a>。本软件仅聚合公开可访问的音乐搜索接口，用于个人学习与试听。请尊重版权，支持正版音乐，下载内容请勿用于商业传播。</p>
    <div class="about-actions">
      <button class="btn btn-ghost" data-clear-history>${icon("trash")} 清空播放历史</button>
      <button class="btn btn-danger-ghost" data-reset-settings>${icon("refresh")} 恢复默认设置</button>
    </div>
  </section>`;

  bindModControls(body, settings);

  body.addEventListener("change", (event) => {
    const el = event.target.closest("[data-setting]");
    if (!el) return;
    const key = el.dataset.setting;
    if (key === "download_dir") return;
    const value = el.type === "number" ? Number(el.value) : el.value;
    const numeric = ["search_size", "source_timeout", "max_concurrent_downloads"].includes(key);
    saveSoon({ [key]: numeric ? Number(value) : value });
    state.settings[key] = numeric ? Number(value) : value;
  });

  body.querySelector("[data-apply-dir]").addEventListener("click", async () => {
    const input = body.querySelector('[data-setting="download_dir"]');
    const value = input.value.trim();
    if (!value) return;
    try {
      const updated = await api.updateSettings({ download_dir: value });
      state.settings = { ...state.settings, ...updated };
      input.value = updated.download_dir;
      toast("下载目录已更新", "success");
    } catch (error) {
      toast(error.message || "目录不可用", "error");
    }
  });
  body.querySelector("[data-open-dir]").addEventListener("click", async () => {
    try {
      await api.openDownloadDir();
    } catch (error) {
      toast(error.message || "无法打开目录", "error");
    }
  });
  body.querySelectorAll("[data-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.toggle;
      const value = !settings[key];
      settings[key] = value;
      btn.classList.toggle("is-on", value);
      btn.setAttribute("aria-checked", String(value));
      state.settings[key] = value;
      saveSoon({ [key]: value });
    });
  });
  body.querySelector("[data-manage-sources]").addEventListener("click", () => {
    openSourceManager(() => {
      const label = body.querySelector('[data-manage-sources]')?.previousElementSibling?.querySelector("span");
      if (label) label.textContent = `当前共 ${state.enabledSources.size} / ${state.catalog.length} 个`;
      render(state.settings);
      emit("sources:changed");
    });
  });

  body.querySelector("[data-install-app]")?.addEventListener("click", async () => {
    const prompt = window.__musicdgInstallPrompt;
    if (!prompt) {
      toast("当前浏览器未提供一键安装入口，可使用「启动 MusicDG 客户端.bat」，或在浏览器菜单中选择「应用 → 安装此站点」", "info", 4800);
      return;
    }
    try {
      prompt.prompt();
      const choice = await prompt.userChoice;
      window.__musicdgInstallPrompt = null;
      toast(choice?.outcome === "accepted" ? "正在安装 MusicDG…" : "已取消安装", "info", 2000);
    } catch (error) {
      toast(error.message || "安装失败", "error");
    }
  });

  body.querySelector("[data-client-help]")?.addEventListener("click", () => {
    openModal({
      title: "桌面客户端说明",
      body: `<div class="client-help">
        <p><strong>方式一：客户端启动器（推荐）</strong></p>
        <p>双击项目目录中的 <code>启动 MusicDG 客户端.bat</code>。它会启动本地服务，并用 Edge/Chrome 的应用窗口打开界面，没有地址栏、标签页和书签栏。</p>
        <p><strong>方式二：安装为桌面应用</strong></p>
        <p>在支持 PWA 的 Edge / Chrome 中点击上方「安装」，或使用浏览器菜单里的「应用 → 安装此站点为应用」。安装后会生成开始菜单和桌面快捷方式。</p>
        <p><strong>方式三：网页版</strong></p>
        <p>直接运行 <code>python app.py</code>，用任意浏览器访问本机地址。</p>
        <p class="muted">客户端与网页版共用同一个本地服务和数据目录，收藏、歌单、下载记录完全同步。</p>
      </div>`,
      actions: [{ label: "知道了", primary: true }],
    });
  });

  body.querySelector("[data-app-window]")?.addEventListener("click", () => {
    const win = window.open(location.origin, "musicdg-window", "popup=yes,width=1440,height=940");
    if (!win) toast("浏览器拦截了弹窗，请允许弹出窗口", "error");
  });
  body.querySelectorAll("[data-theme]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const theme = btn.dataset.theme;
      document.documentElement.dataset.theme = theme;
      state.settings.theme = theme;
      saveLocal({ theme });
      saveSoon({ theme });
      emit("theme:changed", theme);
      body.querySelectorAll("[data-theme]").forEach((b) => b.classList.toggle("is-active", b === btn));
    });
  });
  body.querySelector("[data-clear-history]").addEventListener("click", () => {
    openModal({
      title: "清空播放历史",
      body: `<p class="confirm-text">确定清空全部播放历史吗？此操作不可撤销。</p>`,
      actions: [
        { label: "取消" },
        {
          label: "清空",
          danger: true,
          onClick: async () => {
            await api.clearHistory();
            state.history = [];
            toast("已清空播放历史", "success");
            emit("history:changed");
          },
        },
      ],
    });
  });
  body.querySelector("[data-reset-settings]").addEventListener("click", () => {
    openModal({
      title: "恢复默认设置",
      body: `<p class="confirm-text">将恢复默认的搜索参数、下载设置与音源选择，不会删除收藏、歌单和已下载文件。</p>`,
      actions: [
        { label: "取消" },
        {
          label: "恢复默认",
          danger: true,
          onClick: async () => {
            try {
              const updated = await api.updateSettings({
                search_size: 5,
                source_timeout: 35,
                max_concurrent_downloads: 3,
                save_lyrics: true,
                embed_tags: true,
                enabled_sources: state.defaultSources,
              });
              state.settings = { ...state.settings, ...updated };
              state.enabledSources = new Set(state.defaultSources);
              emit("sources:changed");
              toast("已恢复默认设置", "success");
              render(updated);
            } catch (error) {
              toast(error.message || "恢复失败", "error");
            }
          },
        },
      ],
    });
  });
}

// ---------------------------------------------------------------------------
// Mod manager + mod-provided settings sections
// ---------------------------------------------------------------------------

let modSectionCleanups = [];

function bindModControls(body, settings) {
  body.querySelector("[data-mod-scan]")?.addEventListener("click", async () => {
    try {
      await scanMods();
      toast("已重新扫描 Mod 目录", "success");
      await renderModsCard();
      renderModSettingsSections();
    } catch (error) {
      toast(error.message || "扫描失败", "error");
    }
  });
  body.querySelector("[data-mod-reload-all]")?.addEventListener("click", async () => {
    try {
      await reloadAllMods();
      toast("已重载全部 Mod", "success");
      await renderModsCard();
      renderModSettingsSections();
    } catch (error) {
      toast(error.message || "重载失败", "error");
    }
  });
  body.querySelector("[data-mod-open-dir]")?.addEventListener("click", async () => {
    try {
      await openModsDirectory();
    } catch (error) {
      toast(error.message || "无法打开目录", "error");
    }
  });
  renderModsCard();
  renderModSettingsSections();
}

async function renderModsCard() {
  if (!host) return;
  const list = host.querySelector("[data-mod-list]");
  const dir = host.querySelector("[data-mod-dir]");
  if (!list) return;
  try {
    const info = getModsInfo() || (await refreshMods());
    if (dir) dir.textContent = info.mods_dir || "mods/";
    if (!info.mods.length) {
      list.innerHTML = `<div class="empty-inline">${icon("sparkles")}<p>还没有 Mod，把 Mod 文件夹放进 <code>mods/</code> 后点击「扫描」</p></div>`;
      return;
    }
    list.innerHTML = info.mods.map(modItemHtml).join("");
    list.querySelectorAll("[data-mod-toggle]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.modToggle;
        const mod = info.mods.find((entry) => entry.id === id);
        if (!mod) return;
        btn.disabled = true;
        try {
          if (!mod.enabled && mod.risk === "high") {
            const confirmed = await openModReview(mod, { needConfirm: true });
            if (!confirmed) return;
            await setModEnabled(id, true, { confirm: true });
          } else {
            await setModEnabled(id, !mod.enabled);
          }
          toast(!mod.enabled ? `已启用「${mod.name}」` : `已停用「${mod.name}」`, "success", 1800);
        } catch (error) {
          if (error?.code === "mod_risk_confirmation_required") {
            const confirmed = await openModReview(mod, { needConfirm: true });
            if (confirmed) {
              try {
                await setModEnabled(id, true, { confirm: true });
                toast(`已启用「${mod.name}」`, "success", 1800);
              } catch (inner) {
                toast(inner.message || "启用失败", "error");
              }
            }
          } else {
            toast(error.message || "操作失败", "error");
          }
        } finally {
          await renderModsCard();
          renderModSettingsSections();
        }
      });
    });
    list.querySelectorAll("[data-mod-review]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mod = info.mods.find((entry) => entry.id === btn.dataset.modReview);
        if (mod) openModReview(mod, { needConfirm: false });
      });
    });
    list.querySelectorAll("[data-mod-reload]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.modReload;
        btn.disabled = true;
        try {
          await reloadMod(id);
          toast("Mod 已重载", "success", 1600);
        } catch (error) {
          toast(error.message || "重载失败", "error");
        } finally {
          await renderModsCard();
          renderModSettingsSections();
        }
      });
    });
  } catch (error) {
    list.innerHTML = `<div class="empty-inline">${icon("alert")}<p>读取 Mod 失败：${escapeHtml(error.message || "")}</p></div>`;
  }
}

function modItemHtml(mod) {
  const badges = [];
  if (mod.has_backend) badges.push("后端");
  if (mod.frontend) badges.push("前端");
  if (mod.is_example) badges.push("示例");
  return `<article class="mod-item ${mod.enabled ? "is-on" : ""}">
    <div class="mod-item-head">
      <span class="mod-glyph">${icon("sparkles")}</span>
      <div class="mod-item-title">
        <strong>${escapeHtml(mod.name)}</strong>
        <span class="mod-version">v${escapeHtml(mod.version)}</span>
        <span class="badge risk-${escapeHtml(mod.risk || "low")}" title="${escapeHtml(
          (mod.risk_reasons || []).join("\n")
        )}">${{ high: "高风险", medium: "中风险", low: "低风险" }[mod.risk] || "低风险"}</span>
        ${badges.map((badge) => `<span class="badge">${escapeHtml(badge)}</span>`).join("")}
        ${mod.loaded ? `<span class="badge badge-ok">运行中</span>` : ""}
      </div>
      <div class="mod-item-actions">
        <button class="icon-btn" data-mod-review="${escapeHtml(mod.id)}" title="审查 Mod">${icon("info")}</button>
        <button class="icon-btn" data-mod-reload="${escapeHtml(mod.id)}" title="重载">${icon("refresh")}</button>
        <button class="switch ${mod.enabled ? "is-on" : ""}" data-mod-toggle="${escapeHtml(
          mod.id
        )}" role="switch" aria-checked="${mod.enabled}"><i></i></button>
      </div>
    </div>
    ${mod.description ? `<p class="mod-desc">${escapeHtml(mod.description)}</p>` : ""}
    <div class="mod-meta">
      <span>ID: ${escapeHtml(mod.id)}</span>
      ${mod.author ? `<span>作者: ${escapeHtml(mod.author)}</span>` : ""}
      <span>API v${escapeHtml(String(mod.api_version))}</span>
      ${mod.permissions?.length ? `<span>权限: ${escapeHtml(mod.permissions.join(", "))}</span>` : ""}
    </div>
    ${mod.error ? `<div class="mod-error">${escapeHtml(mod.error)}</div>` : ""}
  </article>`;
}

async function openModReview(mod, { needConfirm = false } = {}) {
  let review = null;
  try {
    review = await api.modReview(mod.id);
  } catch {
    review = {
      risk: mod.risk || "low",
      reasons: mod.risk_reasons || [],
      permissions: mod.permissions || [],
      files: [],
      total_size: 0,
      backend: mod.has_backend,
      frontend: Boolean(mod.frontend),
    };
  }
  const risk = review.risk || mod.risk || "low";
  const reasons = review.reasons || [];
  const files = review.files || [];
  const riskLabel = { high: "高风险", medium: "中风险", low: "低风险" }[risk] || risk;
  const body = document.createElement("div");
  body.className = "risk-review";
  body.innerHTML = `
    <div class="risk-banner risk-${escapeHtml(risk)}">
      <strong>${escapeHtml(riskLabel)}扩展</strong>
      <span>${review.backend ? "包含 Python 后端代码，会在 MusicDG 进程内运行并拥有本机权限。" : "包含前端脚本，会修改页面与播放器状态。"}</span>
    </div>
    <div class="risk-block">
      <h4>风险说明</h4>
      <ul>${(reasons.length ? reasons : ["未声明额外权限"]).map((reason) => `<li>${escapeHtml(reason)}</li>`).join("")}</ul>
    </div>
    <div class="risk-block">
      <h4>声明的权限</h4>
      <div class="pill-row">${
        (review.permissions || []).length
          ? review.permissions.map((permission) => `<span class="pill">${escapeHtml(permission)}</span>`).join("")
          : `<span class="muted">无</span>`
      }</div>
    </div>
    <div class="risk-block">
      <h4>文件清单 <span class="muted">共 ${files.length} 个，${Math.round((review.total_size || 0) / 1024)} KB</span></h4>
      <div class="risk-files">${
        files.length
          ? files
              .map(
                (file) => `<div class="risk-file">
                  <code>${escapeHtml(file.path)}</code>
                  <span>${Math.max(1, Math.round((file.size || 0) / 1024))} KB</span>
                  ${file.sha256 ? `<span class="mono" title="${escapeHtml(file.sha256)}">${escapeHtml(file.sha256.slice(0, 12))}…</span>` : ""}
                </div>`
              )
              .join("")
          : `<span class="muted">无法读取文件清单</span>`
      }</div>
    </div>
    ${
      needConfirm
        ? `<label class="risk-confirm"><input type="checkbox" data-risk-confirm> 我已阅读以上信息，确认信任「${escapeHtml(
            mod.name
          )}」并自行承担运行它的风险</label>`
        : ""
    }
    <p class="about-note">Mod 没有沙箱。只启用你信任的来源；高风险 Mod 的启用请求需要显式确认，服务端也会校验。</p>`;

  return new Promise((resolve) => {
    let settled = false;
    const actions = [{ label: needConfirm ? "取消" : "关闭", onClick: () => { settled = true; resolve(false); } }];
    if (needConfirm) {
      actions.push({
        label: "仍然启用",
        danger: true,
        onClick: () => {
          if (!body.querySelector("[data-risk-confirm]")?.checked) {
            toast("请先勾选「我已阅读并信任」", "info", 1800);
            return false;
          }
          settled = true;
          resolve(true);
        },
      });
    }
    const modal = openModal({
      title: needConfirm ? "安全审查 · 启用高风险 Mod" : "Mod 审查信息",
      body,
      wide: true,
      actions,
      onClose: () => {
        if (!settled) resolve(false);
      },
    });
    const confirmButton = modal.panel.querySelector(".modal-foot .btn-danger");
    if (confirmButton) confirmButton.disabled = true;
    body.querySelector("[data-risk-confirm]")?.addEventListener("change", (event) => {
      if (confirmButton) confirmButton.disabled = !event.target.checked;
    });
  });
}

function renderModSettingsSections() {  if (!host) return;
  const holder = host.querySelector("[data-mod-settings]");
  if (!holder) return;
  for (const cleanup of modSectionCleanups.splice(0)) {
    try {
      cleanup();
    } catch {
      /* ignore */
    }
  }
  const sections = sortedSettingsSections();
  holder.innerHTML = sections
    .map(
      (section) => `<section class="settings-card mod-section" data-mod-section="${escapeHtml(section.id)}">
        <header>${icon("sparkles")}<div><h2>${escapeHtml(section.title || "Mod 设置")}</h2><p>${escapeHtml(
        section.description || `由 ${section.id.split(":")[1] || "Mod"} 提供`
      )}</p></div></header>
        <div class="mod-section-body"></div>
      </section>`
    )
    .join("");
  sections.forEach((section) => {
    const card = holder.querySelector(`[data-mod-section="${CSS.escape(section.id)}"]`);
    const body = card?.querySelector(".mod-section-body");
    if (!body || typeof section.render !== "function") return;
    try {
      const cleanup = section.render(body, { settings: state.settings, section, modId: section.modId });
      if (typeof cleanup === "function") modSectionCleanups.push(cleanup);
    } catch (error) {
      body.innerHTML = `<div class="mod-error">${escapeHtml(String(error?.message || error))}</div>`;
    }
  });
}
