// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
// Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

// MusicDG shell: navigation, player bar, now-playing overlay, queue and shortcuts.

import { api } from "./api.js";
import { addToPlaylistFlow, downloadSong, toggleFavorite } from "./actions.js";
import { customViews, sortedPlayerButtons, sortedSidebarItems } from "./extensions.js";
import { initMods } from "./mods.js";
import {
  audio,
  clearQueue,
  cycleMode,
  next,
  prev,
  removeFromQueue,
  seek,
  setVolume,
  toggleMute,
  togglePlay,
  playQueueIndex,
} from "./player.js";
import { emit, isFavorite, on, saveLocal, state } from "./state.js";
import { mountDownloadsView, unmountDownloadsView } from "./views/downloads.js";
import { mountLibraryView, unmountLibraryView } from "./views/library.js";
import { mountPlaylistsView, unmountPlaylistsView } from "./views/playlists.js";
import { mountSearchView, unmountSearchView, focusSearch, performSearch, refreshSearchView } from "./views/search.js";
import { mountSettingsView, unmountSettingsView } from "./views/settings.js";
import { openSourceManager } from "./sources.js";
import {
  coverMarkup,
  escapeHtml,
  formatTime,
  icon,
  isTypingTarget,
  openModal,
  qualityClass,
  toast,
} from "./util.js";

const NAV_ITEMS = [
  { view: "search", label: "搜索音乐", icon: "search" },
  { view: "favorites", label: "我的收藏", icon: "heart" },
  { view: "playlists", label: "我的歌单", icon: "playlist" },
  { view: "downloads", label: "下载管理", icon: "download" },
  { view: "history", label: "最近播放", icon: "history" },
];

const viewRoot = document.getElementById("view-root");
let currentView = null;
let unmountCurrent = null;
let seeking = false;
let lyricsSongId = null;
let queueOpen = false;

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  window.__musicdgInstallPrompt = event;
  emit("install:available");
});
window.addEventListener("appinstalled", () => {
  window.__musicdgInstallPrompt = null;
  toast("MusicDG 已安装为桌面应用", "success", 2600);
});

const viewMounts = {
  search: mountSearchView,
  favorites: (el) => mountLibraryView(el, { type: "favorites" }),
  history: (el) => mountLibraryView(el, { type: "history" }),
  playlist: (el, param) => mountLibraryView(el, { type: "playlist", id: param }),
  playlists: mountPlaylistsView,
  downloads: mountDownloadsView,
  settings: mountSettingsView,
};

const viewUnmounts = {
  search: unmountSearchView,
  favorites: unmountLibraryView,
  history: unmountLibraryView,
  playlist: unmountLibraryView,
  playlists: unmountPlaylistsView,
  downloads: unmountDownloadsView,
  settings: unmountSettingsView,
};

// ---------------------------------------------------------------------------
// boot
// ---------------------------------------------------------------------------

async function boot() {
  hydrateIcons();
  applyTheme(state.settings.theme);
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
  try {
    const [sourceData, settings, favorites, playlists, downloadsData] = await Promise.all([
      api.sources(),
      api.settings(),
      api.favorites(),
      api.playlists(),
      api.downloads(),
    ]);
    state.catalog = sourceData.sources;
    state.groups = sourceData.groups;
    state.sourceMap = new Map(sourceData.sources.map((src) => [src.key, src]));
    state.defaultSources = sourceData.defaults;
    const enabled = new Set(sourceData.enabled);
    state.enabledSources = enabled;
    state.settings = settings;
    state.recentKeywords = settings.recent_keywords || [];
    state.favorites = new Map(favorites.items.map((song) => [song.id, song]));
    state.playlists = playlists.items;
    state.downloads = downloadsData.tasks;
    applyTheme(settings.theme || "dark");
    navigator.mediaSession && (document.getElementById("audio").volume = state.volume);
  } catch (error) {
    showBootError(error);
    return;
  }
  renderSidebar();
  bindTopbar();
  bindPlayer();
  bindQueue();
  bindNowPlaying();
  bindKeyboard();
  renderPlayer();
  renderQueue();
  updatePlayerButtons();
  renderModPlayerButtons();
  navigate({ view: "search" });

  on("navigate", (payload) => navigate(payload || {}));
  on("mod:navigate", (payload) => navigate(payload || {}));
  on("extensions:changed", () => {
    renderSidebar();
    renderModPlayerButtons();
  });
  on("mods:changed", () => {
    syncSourcesFromMods();
  });
  on("playlists:changed", async () => {
    try {
      state.playlists = (await api.playlists()).items;
      renderSidebarPlaylists();
      if (state.view === "playlists") {
        const el = document.getElementById("view-root");
        if (el) mountPlaylistsView(el);
      }
    } catch {
      /* ignore */
    }
  });
  on("favorites:changed", () => {
    renderSidebar();
    updateLikeButton();
  });
  on("sources:changed", () => {
    renderSidebar();
  });
  on("theme:changed", () => {
    renderSidebar();
  });
  on("downloads:refresh", async () => {
    try {
      state.downloads = (await api.downloads()).tasks;
    } catch {
      /* ignore */
    }
    updateDownloadBadge();
  });
  setInterval(async () => {
    try {
      state.downloads = (await api.downloads()).tasks;
      updateDownloadBadge();
    } catch {
      /* ignore */
    }
  }, 15000);

  initMods().catch((error) => console.error("[MusicDG] init mods failed", error));
}

async function syncSourcesFromMods() {
  try {
    const data = await api.sources();
    const previous = new Set(state.sourceMap.keys());
    const nextMap = new Map(data.sources.map((src) => [src.key, src]));
    let enabledChanged = false;
    for (const src of data.sources) {
      if (!previous.has(src.key) && src.group === "mods" && !state.enabledSources.has(src.key)) {
        state.enabledSources.add(src.key);
        enabledChanged = true;
        toast(`已自动启用 Mod 音源「${src.cn}」`, "info", 2400);
      }
    }
    const valid = new Set(data.sources.map((src) => src.key));
    for (const key of [...state.enabledSources]) {
      if (!valid.has(key)) {
        state.enabledSources.delete(key);
        enabledChanged = true;
      }
    }
    state.catalog = data.sources;
    state.groups = data.groups;
    state.sourceMap = nextMap;
    state.defaultSources = data.defaults;
    if (enabledChanged) {
      await api.updateSettings({ enabled_sources: [...state.enabledSources] }).catch(() => {});
    }
    renderSidebar();
    if (state.view === "search") refreshSearchView();
  } catch (error) {
    console.warn("[MusicDG] refresh sources after mod change failed", error);
  }
}

function showBootError(error) {  viewRoot.innerHTML = `<div class="boot-error"><div class="boot-logo">${icon("headphones")}</div>
    <h1>无法连接 MusicDG 服务</h1>
    <p>${escapeHtml(error.message || "")}</p>
    <p class="muted">请确认终端中的程序仍在运行，然后点击下方按钮重试。</p>
    <button class="btn btn-primary" id="boot-retry">${icon("refresh")} 重新连接</button></div>`;
  document.getElementById("boot-retry")?.addEventListener("click", () => location.reload());
  document.getElementById("player-bar")?.classList.add("is-hidden");
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme === "light" ? "light" : "dark";
}

function hydrateIcons() {
  document.querySelectorAll("[data-icon]").forEach((el) => {
    el.innerHTML = icon(el.dataset.icon);
  });
}

// ---------------------------------------------------------------------------
// navigation
// ---------------------------------------------------------------------------

function navigate({ view = "search", id = null } = {}) {
  const custom = customViews.get(view);
  if (!custom && !viewMounts[view]) view = "search";
  if (unmountCurrent) {
    try {
      unmountCurrent();
    } catch {
      /* ignore */
    }
    unmountCurrent = null;
  }
  state.view = view;
  state.viewParam = id;
  const container = document.createElement("div");
  container.className = "view-container";
  viewRoot.replaceChildren(container);
  currentView = view;
  if (custom) {
    try {
      custom.mount?.(container, { id, navigate, modId: custom.modId || "" });
    } catch (error) {
      console.error("[MusicDG] custom view mount failed", error);
      container.innerHTML = `<div class="empty-state">${icon("alert")}<h3>扩展页面加载失败</h3><p>${escapeHtml(
        String(error?.message || error)
      )}</p></div>`;
    }
    unmountCurrent = custom.unmount ? () => custom.unmount(container) : null;
    renderSidebarActive();
    updateDownloadBadge();
    window.scrollTo({ top: 0 });
    return;
  }
  const mount = viewMounts[view];
  mount(container, id);
  unmountCurrent = viewUnmounts[view] || null;
  renderSidebarActive();
  updateDownloadBadge();
  if (view === "search") {
    setTimeout(() => focusSearch(), 60);
  }
  window.scrollTo({ top: 0 });
}

function renderSidebar() {
  const nav = document.getElementById("nav-main");
  if (!nav) return;
  nav.innerHTML = `
    <div class="nav-group">
      <p class="nav-label">发现</p>
      ${NAV_ITEMS.slice(0, 1)
        .map((item) => navItem(item))
        .join("")}
    </div>
    <div class="nav-group">
      <p class="nav-label">我的音乐</p>
      ${NAV_ITEMS.slice(1, 3)
        .map((item) => navItem(item))
        .join("")}
      <div class="nav-playlists" id="sidebar-playlists"></div>
      ${NAV_ITEMS.slice(3)
        .map((item) => navItem(item))
        .join("")}
    </div>
    ${renderExtensionSidebar()}`;
  nav.querySelectorAll("[data-view]").forEach((btn) => {
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      navigate({ view: btn.dataset.view });
      closeMobileSidebar();
    });
  });
  nav.querySelectorAll("[data-mod-sidebar]").forEach((btn) => {
    const item = sortedSidebarItems().find((entry) => entry.id === btn.dataset.modSidebar);
    if (!item) return;
    btn.addEventListener("click", () => {
      try {
        if (item.view) navigate({ view: item.view });
        else item.onClick?.({ navigate, item });
      } catch (error) {
        console.error("[MusicDG] mod sidebar action failed", error);
        toast("扩展操作失败", "error");
      }
      closeMobileSidebar();
    });
  });
  renderSidebarPlaylists();
  renderSidebarActive();
  updateDownloadBadge();

  const foot = document.getElementById("sidebar-foot");
  foot.innerHTML = `
    <button class="nav-btn" data-open-sources>${icon("sliders")}<span>来源筛选</span><b class="nav-count">${state.enabledSources.size}</b></button>
    <button class="nav-btn" data-client-entry>${icon("disc")}<span>桌面客户端</span><b class="nav-badge">NEW</b></button>
    <button class="nav-btn" data-view="settings">${icon("settings")}<span>设置</span></button>
    <button class="nav-btn" data-theme-toggle>${icon(
      document.documentElement.dataset.theme === "light" ? "sun" : "moon"
    )}<span>切换主题</span></button>
    <div class="sidebar-note">${icon("sparkles")} 永久免费 · 无会员 · 无广告</div>
    <div class="sidebar-legal">© 2026 MusicDG contributors<br>PolyForm Noncommercial 1.0.0</div>`;
  foot.querySelector("[data-open-sources]").addEventListener("click", () => openSourceManager(() => renderSidebar()));
  foot.querySelector("[data-client-entry]").addEventListener("click", () => {
    navigate({ view: "settings" });
    setTimeout(() => {
      document.querySelector("[data-client-card]")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 220);
    closeMobileSidebar();
  });
  foot.querySelector('[data-view="settings"]').addEventListener("click", () => navigate({ view: "settings" }));
  foot.querySelector("[data-theme-toggle]").addEventListener("click", toggleTheme);
}

function navItem(item) {
  const badge =
    item.view === "downloads" ? `<b class="nav-badge" data-download-badge hidden></b>` : "";
  return `<a class="nav-btn" data-view="${item.view}" href="#${item.view}">${icon(item.icon)}<span>${item.label}</span>${badge}</a>`;
}

function renderSidebarPlaylists() {
  const holder = document.getElementById("sidebar-playlists");
  if (!holder) return;
  const items = state.playlists.slice(0, 5);
  holder.innerHTML = items
    .map(
      (pl) =>
        `<a class="nav-sub" data-playlist-id="${escapeHtml(pl.id)}" href="#playlist">${icon("disc")}<span>${escapeHtml(
          pl.name
        )}</span><b>${pl.count}</b></a>`
    )
    .join("");
  holder.querySelectorAll("[data-playlist-id]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      navigate({ view: "playlist", id: link.dataset.playlistId });
    });
  });
}

function renderExtensionSidebar() {
  const items = sortedSidebarItems();
  if (!items.length) return "";
  return `<div class="nav-group nav-group-mod">
    <p class="nav-label">扩展</p>
    ${items
      .map(
        (item) =>
          `<button class="nav-btn" data-mod-sidebar="${escapeHtml(item.id)}" title="${escapeHtml(
            item.label || item.id
          )}">${icon(item.icon || "sparkles")}<span>${escapeHtml(item.label || item.id)}</span>${
            item.badge ? `<b class="nav-badge">${escapeHtml(String(item.badge))}</b>` : ""
          }</button>`
      )
      .join("")}
  </div>`;
}

function renderModPlayerButtons() {
  const holder = document.getElementById("player-mod-buttons");
  if (!holder) return;
  const items = sortedPlayerButtons();
  holder.innerHTML = items
    .map(
      (item) =>
        `<button class="icon-btn mod-player-btn" data-mod-player="${escapeHtml(item.id)}" title="${escapeHtml(
          item.title || item.label || ""
        )}" aria-label="${escapeHtml(item.title || item.label || "扩展操作")}">${icon(item.icon || "sparkles")}</button>`
    )
    .join("");
  holder.hidden = items.length === 0;
  holder.querySelectorAll("[data-mod-player]").forEach((btn) => {
    const item = sortedPlayerButtons().find((entry) => entry.id === btn.dataset.modPlayer);
    if (!item) return;
    btn.addEventListener("click", () => {
      try {
        item.onClick?.({ navigate, state });
      } catch (error) {
        console.error("[MusicDG] mod player button failed", error);
        toast("扩展操作失败", "error");
      }
    });
  });
}

function renderSidebarActive() {
  document.querySelectorAll(".nav-btn[data-view]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.view === currentView);
  });
  document.querySelectorAll("[data-mod-sidebar]").forEach((btn) => {
    const item = sortedSidebarItems().find((entry) => entry.id === btn.dataset.modSidebar);
    btn.classList.toggle("is-active", Boolean(item?.view && item.view === currentView));
  });
}

function updateDownloadBadge() {
  const count = state.downloads.filter((task) => ["downloading", "waiting"].includes(task.status)).length;
  document.querySelectorAll("[data-download-badge]").forEach((badge) => {
    badge.textContent = String(count);
    badge.hidden = count === 0;
  });
}

function toggleTheme() {
  const nextTheme = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  applyTheme(nextTheme);
  state.settings.theme = nextTheme;
  saveLocal({ theme: nextTheme });
  api.updateSettings({ theme: nextTheme }).catch(() => {});
  renderSidebar();
  if (state.view === "settings") {
    const el = document.getElementById("view-root");
    if (el) mountSettingsView(el);
  }
}

function closeMobileSidebar() {
  document.body.classList.remove("sidebar-open");
}

// ---------------------------------------------------------------------------
// topbar
// ---------------------------------------------------------------------------

function bindTopbar() {
  const form = document.getElementById("top-search-form");
  const input = document.getElementById("top-search-input");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = input.value.trim();
    if (!query) return;
    navigate({ view: "search" });
    setTimeout(() => performSearch(query), 30);
  });
  document.getElementById("mobile-menu")?.addEventListener("click", () => {
    document.body.classList.toggle("sidebar-open");
  });
  document.getElementById("top-downloads")?.addEventListener("click", () => navigate({ view: "downloads" }));
  document.getElementById("top-sources")?.addEventListener("click", () => openSourceManager(() => renderSidebar()));
  document.getElementById("sidebar-close")?.addEventListener("click", closeMobileSidebar);
  document.getElementById("sidebar-backdrop")?.addEventListener("click", closeMobileSidebar);
  document.addEventListener("click", (event) => {
    if (!document.body.classList.contains("sidebar-open")) return;
    if (event.target.closest(".sidebar") || event.target.closest("#mobile-menu")) return;
    closeMobileSidebar();
  });
}

// ---------------------------------------------------------------------------
// player bar
// ---------------------------------------------------------------------------

function bindPlayer() {
  const playBtn = document.getElementById("player-play");
  const prevBtn = document.getElementById("player-prev");
  const nextBtn = document.getElementById("player-next");
  const modeBtn = document.getElementById("player-mode");
  const likeBtn = document.getElementById("player-like");
  const volumeBtn = document.getElementById("volume-btn");
  const volume = document.getElementById("volume-slider");
  const seekBar = document.getElementById("seek-bar");
  const queueBtn = document.getElementById("player-queue");
  const lyricBtn = document.getElementById("player-lyric");
  const coverBtn = document.getElementById("player-cover");
  const titleBtn = document.getElementById("player-title");
  const expandBtn = document.getElementById("player-expand");

  playBtn.addEventListener("click", () => togglePlay());
  prevBtn.addEventListener("click", () => prev());
  nextBtn.addEventListener("click", () => next(false));
  modeBtn.addEventListener("click", () => {
    cycleMode();
    updateModeButton();
  });
  likeBtn.addEventListener("click", () => state.current && toggleFavorite(state.current));
  volumeBtn.addEventListener("click", () => toggleMute());
  volume.addEventListener("input", () => setVolume(Number(volume.value) / 100));
  seekBar.addEventListener("input", () => {
    seeking = true;
    const duration = audio.duration || state.current?.duration_s || 0;
    document.getElementById("time-current").textContent = formatTime((Number(seekBar.value) / 1000) * duration);
  });
  seekBar.addEventListener("change", () => {
    const duration = audio.duration || state.current?.duration_s || 0;
    seek((Number(seekBar.value) / 1000) * duration);
    seeking = false;
  });
  queueBtn.addEventListener("click", toggleQueue);
  lyricBtn.addEventListener("click", () => openNowPlaying(true));
  coverBtn.addEventListener("click", () => openNowPlaying(false));
  titleBtn.addEventListener("click", () => openNowPlaying(false));
  expandBtn.addEventListener("click", () => openNowPlaying(false));

  // Mini context menu for the current track.
  document.getElementById("player-more")?.addEventListener("click", (event) => {
    if (!state.current) return;
    const rect = event.currentTarget.getBoundingClientRect();
    import("./actions.js").then(({ showSongMenu }) =>
      showSongMenu({ preventDefault() {}, clientX: rect.left, clientY: rect.top - 10 }, state.current, {
        list: state.queue,
        index: state.queueIndex,
      })
    );
  });

  on("player:track", (song) => {
    renderPlayer(song);
    if (state.nowPlayingOpen) {
      renderNowPlayingTrack(song);
      loadLyrics(song);
    }
    markActiveListCurrent();
  });
  on("player:state", () => {
    updatePlayerButtons();
    markActiveListCurrent();
  });
  on("player:time", ({ currentTime, duration }) => {
    if (!seeking) {
      const total = duration || state.current?.duration_s || 0;
      const value = total ? (currentTime / total) * 1000 : 0;
      seekBar.value = String(Math.min(1000, Math.max(0, value)));
      seekBar.style.setProperty("--range-progress", `${Math.min(100, (value / 1000) * 100)}%`);
    }
    document.getElementById("time-current").textContent = formatTime(currentTime);
    document.getElementById("time-total").textContent = formatTime(duration || state.current?.duration_s || 0);
    updateLyricsHighlight(currentTime);
  });
  on("player:buffered", ({ buffered, duration }) => {
    const percent = duration ? Math.min(100, (buffered / duration) * 100) : 0;
    document.getElementById("seek-buffered").style.width = `${percent}%`;
  });
  on("player:volume", ({ volume: v, muted }) => {
    volume.value = String(Math.round(v * 100));
    volume.style.setProperty("--range-progress", `${v * 100}%`);
    volumeBtn.innerHTML = icon(muted || v === 0 ? "volumeX" : "volume");
  });
  on("player:mode", updateModeButton);
  on("player:hls", ({ progress }) => {
    const label = document.getElementById("player-sub");
    if (label) label.textContent = `正在准备 HLS 音频… ${Math.round(progress * 100)}%`;
  });
  volume.value = String(Math.round(state.volume * 100));
  setVolume(state.volume, { persist: false });
  updateModeButton();
}

function renderPlayer(song = state.current) {
  const cover = document.getElementById("player-cover");
  const title = document.getElementById("player-title");
  const sub = document.getElementById("player-sub");
  if (!song) {
    cover.innerHTML = icon("music");
    title.textContent = "还没有播放歌曲";
    sub.textContent = "搜索一首歌，开始你的音乐时光";
    document.getElementById("player-like").disabled = true;
    document.getElementById("time-current").textContent = "0:00";
    document.getElementById("time-total").textContent = "0:00";
    document.getElementById("seek-bar").value = "0";
    document.title = "MusicDG · 聚合音乐";
    return;
  }
  cover.innerHTML = song.cover
    ? `<img src="${escapeHtml(song.cover)}" alt="" onerror="this.remove()">${icon("music")}`
    : icon("music");
  title.textContent = song.title;
  sub.textContent = `${song.singers}${song.preview ? " · 试听片段" : ""}`;
  document.getElementById("player-like").disabled = false;
  updateLikeButton();
  const duration = audio.duration || song.duration_s || 0;
  document.getElementById("time-total").textContent = formatTime(duration);
  document.title = `▶ ${song.title} - ${song.singers} · MusicDG`;
  if (state.nowPlayingOpen) updateNowPlayingMeta(song);
}

function updateLikeButton() {
  const btn = document.getElementById("player-like");
  const liked = state.current && isFavorite(state.current.id);
  btn.classList.toggle("is-active", Boolean(liked));
  btn.innerHTML = icon("heart");
}

function updatePlayerButtons() {
  const playBtn = document.getElementById("player-play");
  if (!playBtn) return;
  playBtn.innerHTML = icon(state.playing ? "pause" : "play");
  playBtn.classList.toggle("is-playing", state.playing);
  document.getElementById("player-bar")?.classList.toggle("is-loading", state.loadingAudio);
  const npPlay = document.getElementById("np-play");
  if (npPlay) npPlay.innerHTML = icon(state.playing ? "pause" : "play");
}

function updateModeButton() {
  const btn = document.getElementById("player-mode");
  const label = { loop: "列表循环", one: "单曲循环", shuffle: "随机播放" }[state.mode];
  btn.innerHTML = icon(state.mode === "one" ? "repeatOne" : state.mode === "shuffle" ? "shuffle" : "repeat");
  btn.title = `播放模式：${label}`;
  btn.classList.toggle("is-active", state.mode !== "loop");
  const npMode = document.getElementById("np-mode");
  if (npMode) npMode.innerHTML = btn.innerHTML;
}

function markActiveListCurrent() {
  const list = document.querySelector(".view-container .track-list, .view-container [data-list], .library-body, .download-body");
  document.querySelectorAll(".track").forEach((row) => {
    const active = state.current && row.dataset.id === state.current.id;
    row.classList.toggle("is-current", Boolean(active));
    const play = row.querySelector(".track-play");
    if (play) play.innerHTML = icon(active && state.playing ? "pause" : "play");
  });
}

// ---------------------------------------------------------------------------
// now playing
// ---------------------------------------------------------------------------

function bindNowPlaying() {
  document.getElementById("np-close").addEventListener("click", closeNowPlaying);
  document.getElementById("np-play").addEventListener("click", () => togglePlay());
  document.getElementById("np-prev").addEventListener("click", () => prev());
  document.getElementById("np-next").addEventListener("click", () => next(false));
  document.getElementById("np-like").addEventListener("click", () => state.current && toggleFavorite(state.current));
  document.getElementById("np-mode").addEventListener("click", () => {
    cycleMode();
    updateModeButton();
  });
  document.getElementById("np-queue").addEventListener("click", () => {
    closeNowPlaying();
    toggleQueue(true);
  });
  const seekBar = document.getElementById("np-seek");
  seekBar.addEventListener("input", () => {
    const duration = audio.duration || state.current?.duration_s || 0;
    if (duration) seek((Number(seekBar.value) / 1000) * duration);
  });
  document.getElementById("now-playing").addEventListener("mousedown", (event) => {
    if (event.target.id === "now-playing") closeNowPlaying();
  });
  on("player:time", ({ currentTime, duration }) => {
    if (!state.nowPlayingOpen) return;
    const total = duration || state.current?.duration_s || 0;
    const value = total ? Math.min(1000, (currentTime / total) * 1000) : 0;
    const seek = document.getElementById("np-seek");
    seek.value = String(value);
    seek.style.setProperty("--range-progress", `${Math.min(100, (value / 1000) * 100)}%`);
    document.getElementById("np-time").textContent = `${formatTime(currentTime)} / ${formatTime(total)}`;
  });
  on("player:track", (song) => {
    if (song) updateNowPlayingMeta(song);
  });
  on("favorites:changed", () => {
    if (state.current) document.getElementById("np-like")?.classList.toggle("is-active", isFavorite(state.current.id));
  });
}

function openNowPlaying(scrollLyrics = false) {
  if (!state.current) return;
  const panel = document.getElementById("now-playing");
  panel.hidden = false;
  state.nowPlayingOpen = true;
  renderNowPlayingTrack(state.current);
  loadLyrics(state.current);
  requestAnimationFrame(() => panel.classList.add("is-open"));
  if (scrollLyrics) setTimeout(scrollLyricsToCurrent, 300);
}

function closeNowPlaying() {
  const panel = document.getElementById("now-playing");
  panel.classList.remove("is-open");
  state.nowPlayingOpen = false;
  setTimeout(() => {
    panel.hidden = true;
  }, 260);
}

function renderNowPlayingTrack(song) {
  updateNowPlayingMeta(song);
  const panel = document.getElementById("now-playing");
  const bg = song.cover ? `url("${song.cover}")` : "none";
  panel.style.setProperty("--np-cover", bg);
  loadLyrics(song);
}

function updateNowPlayingMeta(song) {
  document.getElementById("np-cover").innerHTML = song.cover
    ? `<img src="${escapeHtml(song.cover)}" alt="" onerror="this.remove()">${icon("music")}`
    : icon("music");
  document.getElementById("np-title").textContent = song.title;
  document.getElementById("np-artist").textContent = song.singers;
  document.getElementById("np-album").textContent = `${song.album || "未知专辑"} · ${song.source_label}`;
  document.getElementById("np-like").classList.toggle("is-active", isFavorite(song.id));
  document.getElementById("np-play").innerHTML = icon(state.playing ? "pause" : "play");
}

// ---------------------------------------------------------------------------
// lyrics
// ---------------------------------------------------------------------------

async function loadLyrics(song) {
  if (!song || lyricsSongId === song.id) return;
  lyricsSongId = song.id;
  state.lyrics = { lines: [], current: -1, loading: true, raw: "" };
  renderLyrics();
  const text = await api.lyric(song.id).catch(() => "");
  if (lyricsSongId !== song.id) return;
  const lines = parseLrc(text);
  state.lyrics = { lines, current: -1, loading: false, raw: text };
  renderLyrics();
  scrollLyricsToCurrent();
}

function parseLrc(text) {
  if (!text) return [];
  const lines = [];
  const timeRe = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
  for (const rawLine of text.split(/\r?\n/)) {
    const stamps = [];
    let match;
    let lastIndex = 0;
    while ((match = timeRe.exec(rawLine))) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const fraction = match[3] ? Number(match[3].padEnd(3, "0")) / 1000 : 0;
      stamps.push(minutes * 60 + seconds + fraction);
      lastIndex = match.index + match[0].length;
    }
    const content = rawLine.slice(lastIndex).trim();
    if (!content) continue;
    if (!stamps.length) {
      if (/^\[[a-zA-Z]+:.*\]$/.test(content)) continue;
      if (!lines.length && !content.startsWith("[")) lines.push({ time: null, text: content });
      continue;
    }
    for (const time of stamps) lines.push({ time, text: content });
  }
  lines.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  return lines;
}

function renderLyrics() {
  const holder = document.getElementById("np-lyrics");
  if (!holder) return;
  if (state.lyrics.loading) {
    holder.innerHTML = `<div class="lyrics-loading"><span class="spinner"></span> 正在加载歌词…</div>`;
    return;
  }
  if (!state.lyrics.lines.length) {
    holder.innerHTML = `<div class="lyrics-empty">${icon("lyrics")}<p>暂无歌词</p><span>纯音乐，或者这个音源没有提供歌词</span></div>`;
    return;
  }
  holder.innerHTML = `<div class="lyrics-inner">${state.lyrics.lines
    .map(
      (line, index) =>
        `<p class="lyric-line ${line.time === null ? "is-plain" : ""}" data-line="${index}" ${
          line.time !== null ? `data-time="${line.time}"` : ""
        }>${escapeHtml(line.text)}</p>`
    )
    .join("")}</div>`;
  holder.querySelectorAll("[data-time]").forEach((line) => {
    line.addEventListener("click", () => {
      seek(Number(line.dataset.time));
      if (audio.paused) togglePlay();
    });
  });
}

function updateLyricsHighlight(currentTime) {
  if (!state.nowPlayingOpen || !state.lyrics.lines.length) return;
  const lines = state.lyrics.lines;
  let index = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time !== null && lines[i].time <= currentTime + 0.18) index = i;
    else if (lines[i].time !== null && lines[i].time > currentTime + 0.18) break;
  }
  if (index === state.lyrics.current) return;
  state.lyrics.current = index;
  const holder = document.getElementById("np-lyrics");
  holder.querySelectorAll(".lyric-line").forEach((line, i) => {
    line.classList.toggle("is-active", i === index);
  });
  const active = holder.querySelector(".lyric-line.is-active");
  if (active) {
    const panel = holder;
    const target = active.offsetTop - panel.clientHeight / 2 + active.clientHeight / 2;
    panel.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
  }
}

function scrollLyricsToCurrent() {
  updateLyricsHighlight(audio.currentTime || 0);
}

// ---------------------------------------------------------------------------
// queue
// ---------------------------------------------------------------------------

function bindQueue() {
  document.getElementById("queue-close").addEventListener("click", () => toggleQueue(false));
  document.getElementById("queue-clear").addEventListener("click", () => {
    clearQueue();
    toast("队列已清空", "info");
  });
  document.getElementById("queue-panel").addEventListener("click", (event) => {
    if (event.target.closest(".queue-item")) return;
  });
  on("queue:changed", () => {
    renderQueue();
    document.getElementById("player-queue-count").textContent = String(state.queue.length);
  });
  document.addEventListener("mousedown", (event) => {
    if (!queueOpen) return;
    if (event.target.closest("#queue-panel") || event.target.closest("#player-queue")) return;
    toggleQueue(false);
  });
}

function toggleQueue(force = null) {
  queueOpen = force === null ? !queueOpen : force;
  state.queueOpen = queueOpen;
  const panel = document.getElementById("queue-panel");
  panel.classList.toggle("is-open", queueOpen);
  document.body.classList.toggle("queue-open", queueOpen);
  if (queueOpen) renderQueue();
}

function renderQueue() {
  const list = document.getElementById("queue-list");
  const count = document.getElementById("queue-count");
  const total = document.getElementById("queue-total");
  if (!list) return;
  count.textContent = `${state.queue.length} 首`;
  total.textContent = `总时长 ${formatTime(
    state.queue.reduce((sum, song) => sum + (Number(song.duration_s) || 0), 0)
  )}`;
  document.getElementById("player-queue-count").textContent = String(state.queue.length);
  if (!state.queue.length) {
    list.innerHTML = `<div class="empty-inline">${icon("queue")}<p>队列还是空的</p></div>`;
    return;
  }
  list.innerHTML = state.queue
    .map(
      (song, index) => `
    <div class="queue-item ${index === state.queueIndex ? "is-current" : ""}" data-queue-index="${index}">
      <span class="queue-index">${index === state.queueIndex ? icon("volume") : index + 1}</span>
      ${coverMarkup(song, "cover cover-xs")}
      <div class="queue-meta">
        <div class="queue-title">${escapeHtml(song.title)}</div>
        <div class="queue-sub">${escapeHtml(song.singers)} · ${escapeHtml(song.source_label)}</div>
      </div>
      <span class="queue-time">${escapeHtml(song.duration || formatTime(song.duration_s))}</span>
      <button class="icon-btn queue-remove" data-queue-remove="${index}" aria-label="移除">${icon("x")}</button>
    </div>`
    )
    .join("");
  list.querySelectorAll(".queue-item").forEach((item) => {
    item.addEventListener("click", (event) => {
      if (event.target.closest("[data-queue-remove]")) return;
      playQueueIndex(Number(item.dataset.queueIndex));
    });
  });
  list.querySelectorAll("[data-queue-remove]").forEach((btn) => {
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      removeFromQueue(Number(btn.dataset.queueRemove));
    });
  });
}

// ---------------------------------------------------------------------------
// keyboard
// ---------------------------------------------------------------------------

function bindKeyboard() {
  document.addEventListener("keydown", (event) => {
    const meta = event.metaKey || event.ctrlKey;
    if (meta && event.key.toLowerCase() === "k") {
      event.preventDefault();
      document.getElementById("top-search-input")?.focus();
      return;
    }
    if (event.key === "Escape") {
      if (state.nowPlayingOpen) {
        closeNowPlaying();
        return;
      }
      if (queueOpen) {
        toggleQueue(false);
        return;
      }
      closeMobileSidebar();
      return;
    }
    if (isTypingTarget(event.target)) return;
    if (meta || event.altKey) return;
    switch (event.code) {
      case "Space":
        event.preventDefault();
        togglePlay();
        break;
      case "ArrowRight":
        event.preventDefault();
        seek((audio.currentTime || 0) + 5);
        break;
      case "ArrowLeft":
        event.preventDefault();
        seek((audio.currentTime || 0) - 5);
        break;
      case "ArrowUp":
        event.preventDefault();
        setVolume(state.volume + 0.05);
        break;
      case "ArrowDown":
        event.preventDefault();
        setVolume(state.volume - 0.05);
        break;
      case "KeyM":
        toggleMute();
        break;
      case "KeyQ":
        toggleQueue();
        break;
      case "KeyL":
        if (state.nowPlayingOpen) closeNowPlaying();
        else openNowPlaying(true);
        break;
      case "KeyF":
        if (state.current) toggleFavorite(state.current);
        break;
      case "KeyD":
        if (state.current) downloadSong(state.current);
        break;
      default:
        break;
    }
  });
}

// ---------------------------------------------------------------------------
// start
// ---------------------------------------------------------------------------

boot();
