// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
// Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

// Mod loader + the JavaScript API handed to mods.
//
// Mods are trusted code: they receive raw access to state, DOM, player and the
// backend API, and may create windows / replace UI. Only install trusted mods.

import { api } from "./api.js";
import { emit, on, state } from "./state.js";
import * as ext from "./extensions.js";
import {
  closeModal,
  coverMarkup,
  debounce,
  escapeHtml,
  formatBytes,
  formatDate,
  formatEta,
  formatSpeed,
  formatTime,
  icon,
  isTypingTarget,
  openModal,
  qualityClass,
  toast,
} from "./util.js";

let modsInfo = null;
const loadedMods = new Map(); // modId -> { cleanups: [], styles: [], module }
const modEventHandlers = new Map(); // type -> Set of { cb, modId }
const modWindows = new Map(); // windowId -> { el, modId, close }
let eventSource = null;
let zCounter = 9000;
let windowCounter = 0;

// ---------------------------------------------------------------------------
// Mod event stream
// ---------------------------------------------------------------------------

function ensureEventStream() {
  if (eventSource) return;
  eventSource = new EventSource("/api/mods/events");
  eventSource.onmessage = (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    dispatchModEvent(message);
  };
  eventSource.onerror = () => {
    /* EventSource reconnects automatically */
  };
}

function dispatchModEvent(message) {
  const handlers = modEventHandlers.get(message.type);
  if (handlers) {
    for (const entry of [...handlers]) {
      if (entry.modId && entry.modId !== message.mod) continue;
      try {
        entry.cb(message.data, message);
      } catch (error) {
        console.error("[MusicDG mod event]", message.type, error);
      }
    }
  }
  emit("mod:event", message);
}

export function onModEvent(type, cb, modId = null) {
  if (!modEventHandlers.has(type)) modEventHandlers.set(type, new Set());
  const entry = { cb, modId };
  modEventHandlers.get(type).add(entry);
  return () => modEventHandlers.get(type)?.delete(entry);
}

// ---------------------------------------------------------------------------
// Mod windows (high-privilege floating windows)
// ---------------------------------------------------------------------------

function createWindow(options = {}) {
  const root = document.getElementById("mod-window-root");
  if (!root) throw new Error("mod window root missing");
  const id = `modwin-${++windowCounter}`;
  const el = document.createElement("section");
  el.className = `mod-window ${options.className || ""}`.trim();
  el.dataset.modWindow = id;
  el.style.width = `${Math.max(180, Number(options.width) || 360)}px`;
  el.style.height = `${Math.max(90, Number(options.height) || 220)}px`;
  const cascade = (windowCounter % 6) * 26;
  el.style.left = `${Math.max(8, Number(options.x) || 120 + cascade)}px`;
  el.style.top = `${Math.max(8, Number(options.y) || 100 + cascade)}px`;
  el.style.zIndex = String(options.alwaysOnTop ? 9500 : ++zCounter);
  el.style.resize = options.resizable === false ? "none" : "both";

  el.innerHTML = `
    <header class="mod-window-head">
      <span class="mod-window-dot"></span>
      <span class="mod-window-title">${escapeHtml(options.title || "Mod 窗口")}</span>
      <span class="mod-window-actions">
        ${options.closable === false ? "" : '<button class="icon-btn" data-mod-close aria-label="关闭">' + icon("x") + "</button>"}
      </span>
    </header>
    <div class="mod-window-body"></div>`;
  const body = el.querySelector(".mod-window-body");
  if (typeof options.content === "string") body.innerHTML = options.content;
  else if (options.content instanceof Node) body.appendChild(options.content);

  const head = el.querySelector(".mod-window-head");
  let drag = null;
  head.addEventListener("pointerdown", (event) => {
    if (event.target.closest("button")) return;
    drag = { x: event.clientX, y: event.clientY, left: el.offsetLeft, top: el.offsetTop };
    head.setPointerCapture(event.pointerId);
    focusWindow();
    event.preventDefault();
  });
  head.addEventListener("pointermove", (event) => {
    if (!drag) return;
    el.style.left = `${Math.max(0, drag.left + event.clientX - drag.x)}px`;
    el.style.top = `${Math.max(0, drag.top + event.clientY - drag.y)}px`;
  });
  head.addEventListener("pointerup", () => {
    drag = null;
  });
  head.addEventListener("pointercancel", () => {
    drag = null;
  });

  const focusWindow = () => {
    el.style.zIndex = String(options.alwaysOnTop ? 9500 : ++zCounter);
    root.querySelectorAll(".mod-window").forEach((node) => node.classList.remove("is-focused"));
    el.classList.add("is-focused");
  };
  el.addEventListener("mousedown", focusWindow);
  root.appendChild(el);
  focusWindow();

  const close = () => {
    el.remove();
    modWindows.delete(id);
    options.onClose?.();
  };
  el.querySelector("[data-mod-close]")?.addEventListener("click", close);
  const record = { el, modId: options.modId || "", close, title: options.title };
  modWindows.set(id, record);
  return {
    id,
    el,
    body,
    close,
    focus: focusWindow,
    setTitle(title) {
      el.querySelector(".mod-window-title").textContent = title;
    },
    setContent(content) {
      body.innerHTML = "";
      if (typeof content === "string") body.innerHTML = content;
      else if (content instanceof Node) body.appendChild(content);
    },
    setSize(width, height) {
      if (width) el.style.width = `${Math.max(180, Number(width))}px`;
      if (height) el.style.height = `${Math.max(90, Number(height))}px`;
    },
    moveTo(x, y) {
      if (Number.isFinite(x)) el.style.left = `${x}px`;
      if (Number.isFinite(y)) el.style.top = `${y}px`;
    },
    show() {
      el.hidden = false;
    },
    hide() {
      el.hidden = true;
    },
  };
}

function closeModWindows(modId) {
  for (const [id, record] of [...modWindows.entries()]) {
    if (!modId || record.modId === modId) {
      record.close();
      modWindows.delete(id);
    }
  }
}

function copyStylesToDocument(targetDocument) {
  targetDocument.documentElement.dataset.theme = document.documentElement.dataset.theme;
  for (const sheet of document.styleSheets) {
    try {
      const css = [...sheet.cssRules].map((rule) => rule.cssText).join("\n");
      const style = targetDocument.createElement("style");
      style.textContent = css;
      targetDocument.head.appendChild(style);
    } catch {
      if (sheet.href) {
        const link = targetDocument.createElement("link");
        link.rel = "stylesheet";
        link.href = sheet.href;
        targetDocument.head.appendChild(link);
      }
    }
  }
}

/**
 * Open a real OS-level floating window.
 *
 * Uses Document Picture-in-Picture (always-on-top, survives switching apps) in
 * Chromium 116+, otherwise falls back to a popup browser window. This is
 * different from createWindow(), which is an in-page panel.
 */
async function openFloatingWindow(options = {}) {
  const width = Math.max(220, Number(options.width) || 340);
  const height = Math.max(120, Number(options.height) || 200);
  const title = options.title || "MusicDG 悬浮窗";

  if (window.documentPictureInPicture && typeof window.documentPictureInPicture.requestWindow === "function") {
    const pipWindow = await window.documentPictureInPicture.requestWindow({ width, height });
    copyStylesToDocument(pipWindow.document);
    pipWindow.document.title = title;
    pipWindow.document.body.className = `pip-window ${options.className || ""}`.trim();
    const body = pipWindow.document.createElement("div");
    body.className = "pip-body";
    pipWindow.document.body.appendChild(body);
    const controller = {
      kind: "pip",
      window: pipWindow,
      body,
      close() {
        pipWindow.close();
      },
      focus() {
        pipWindow.focus();
      },
      setTitle(value) {
        pipWindow.document.title = value;
      },
    };
    let closed = false;
    const onHide = () => {
      if (closed) return;
      closed = true;
      options.onClose?.();
    };
    pipWindow.addEventListener("pagehide", onHide);
    if (typeof options.render === "function") await options.render(body, controller);
    else if (options.content) body.innerHTML = options.content;
    return controller;
  }

  const popup = window.open(
    "",
    `musicdg-floating-${Date.now()}`,
    `popup=yes,width=${width},height=${height},left=${Math.max(20, window.screenX + 80)},top=${Math.max(
      20,
      window.screenY + 80
    )}`
  );
  if (!popup) {
    toast("浏览器拦截了悬浮窗口，请允许弹出窗口后重试", "error", 3200);
    return null;
  }
  popup.document.open();
  popup.document.write(
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body class="pip-window"></body></html>`
  );
  popup.document.close();
  copyStylesToDocument(popup.document);
  popup.document.title = title;
  popup.document.body.className = `pip-window ${options.className || ""}`.trim();
  const body = popup.document.createElement("div");
  body.className = "pip-body";
  popup.document.body.appendChild(body);
  const controller = {
    kind: "popup",
    window: popup,
    body,
    close() {
      try {
        popup.close();
      } catch {
        /* ignore */
      }
    },
    focus() {
      popup.focus();
    },
    setTitle(value) {
      popup.document.title = value;
    },
  };
  let closed = false;
  const onHide = () => {
    if (closed) return;
    closed = true;
    options.onClose?.();
  };
  popup.addEventListener("pagehide", onHide);
  if (typeof options.render === "function") await options.render(body, controller);
  else if (options.content) body.innerHTML = options.content;
  return controller;
}

// ---------------------------------------------------------------------------
// Shared API object
// ---------------------------------------------------------------------------

const playerApi = {
  get current() {
    return state.current;
  },
  get playing() {
    return state.playing;
  },
  get loading() {
    return state.loadingAudio;
  },
  get volume() {
    return state.volume;
  },
  get mode() {
    return state.mode;
  },
  get queue() {
    return state.queue;
  },
  async play(song) {
    const player = await import("./player.js");
    return player.playSong(song);
  },
  async pause() {
    const player = await import("./player.js");
    player.pause();
  },
  async toggle() {
    const player = await import("./player.js");
    player.togglePlay();
  },
  async next() {
    const player = await import("./player.js");
    player.next(false);
  },
  async prev() {
    const player = await import("./player.js");
    player.prev();
  },
  async seek(seconds) {
    const player = await import("./player.js");
    player.seek(seconds);
  },
  async setVolume(value) {
    const player = await import("./player.js");
    player.setVolume(value);
  },
  async enqueue(song, options) {
    const player = await import("./player.js");
    player.enqueue(song, options);
  },
  async playQueueIndex(index) {
    const player = await import("./player.js");
    return player.playQueueIndex(index);
  },
  get audio() {
    return document.getElementById("audio");
  },
};

const uiApi = {
  toast,
  openModal,
  closeModal,
  icon,
  escapeHtml,
  coverMarkup,
  qualityClass,
  formatTime,
  formatBytes,
  formatSpeed,
  formatEta,
  formatDate,
  createWindow,
  openFloatingWindow,
  addStyle: (id, css) => ext.addStyle(id, css),
  removeStyle: (id) => ext.removeStyle(id),
  addView: (def) => ext.addView(def),
  addSidebarItem: (def) => ext.addSidebarItem(def),
  addSettingsSection: (def) => ext.addSettingsSection(def),
  addPlayerButton: (def) => ext.addPlayerButton(def),
  addContextMenuItem: (def) => ext.addContextMenuItem(def),
  refresh() {
    emit("extensions:changed");
  },
  confirm(message, { title = "确认操作", confirmText = "确定", danger = false } = {}) {
    return new Promise((resolve) => {
      let settled = false;
      openModal({
        title,
        body: `<p class="confirm-text">${escapeHtml(message)}</p>`,
        actions: [
          { label: "取消", onClick: () => { settled = true; resolve(false); } },
          {
            label: confirmText,
            danger,
            onClick: () => {
              settled = true;
              resolve(true);
            },
          },
        ],
        onClose: () => {
          if (!settled) resolve(false);
        },
      });
    });
  },
};

const eventsApi = {
  on,
  emit,
  onMod: onModEvent,
};

const routerApi = {
  navigate(payload = {}) {
    emit("mod:navigate", payload);
  },
  get view() {
    return state.view;
  },
  get param() {
    return state.viewParam;
  },
  goBack() {
    emit("mod:navigate", { view: "search" });
  },
};

const globalAPI = {
  name: "MusicDG",
  version: "1.0.0",
  apiVersion: 1,
  runtime: {
    get port() {
      return Number(location.port) || (location.protocol === "https:" ? 443 : 80);
    },
    get baseUrl() {
      return location.origin;
    },
  },
  state,
  api,
  player: playerApi,
  ui: uiApi,
  events: eventsApi,
  router: routerApi,
  mods: {
    on: onModEvent,
    publish: (modId, type, data) => api.publishModEvent(modId, type, data),
    list: () => modsInfo?.mods || [],
    get info() {
      return modsInfo;
    },
  },
  dom: {
    get root() {
      return document.getElementById("view-root");
    },
    get body() {
      return document.body;
    },
    get player() {
      return document.getElementById("player-bar");
    },
    get sidebar() {
      return document.getElementById("sidebar");
    },
    get audio() {
      return document.getElementById("audio");
    },
  },
  utils: {
    debounce,
    isTypingTarget,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  },
  log: (...args) => console.log("[MusicDG]", ...args),
};

window.MusicDG = globalAPI;

// ---------------------------------------------------------------------------
// Per-mod facade (scopes ids / settings / events to this mod)
// ---------------------------------------------------------------------------

function createFacade(mod) {
  const modId = mod.id;
  const prefix = (local) => `mod:${modId}:${local}`;
  const settings = {
    async all() {
      return (await api.modSettings(modId)).settings;
    },
    async get(key, fallback = null) {
      const data = await this.all();
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : fallback;
    },
    async set(key, value) {
      const data = await this.all();
      data[key] = value;
      await api.updateModSettings(modId, data);
      return value;
    },
    async update(patch) {
      return (await api.updateModSettings(modId, patch)).settings;
    },
  };

  const ui = {
    ...uiApi,
    addView(def) {
      const fullId = prefix(def.id || "view");
      ext.addView({ ...def, id: fullId, modId });
      return fullId;
    },
    addSidebarItem(def) {
      const id = prefix(def.id || "sidebar");
      ext.addSidebarItem({ ...def, id, modId });
      return id;
    },
    addSettingsSection(def) {
      const id = prefix(def.id || "settings");
      ext.addSettingsSection({ ...def, id, modId });
      return id;
    },
    addPlayerButton(def) {
      const id = prefix(def.id || "player");
      ext.addPlayerButton({ ...def, id, modId });
      return id;
    },
    addContextMenuItem(def) {
      const id = prefix(def.id || "menu");
      ext.addContextMenuItem({ ...def, id, modId });
      return id;
    },
    addStyle(css) {
      const id = prefix(`style-${++windowCounter}`);
      ext.addStyle(id, css);
      return () => ext.removeStyle(id);
    },
    createWindow(options = {}) {
      return createWindow({ ...options, modId });
    },
  };

  return {
    ...globalAPI,
    mod: {
      id: modId,
      manifest: mod,
      settings,
      on(type, cb) {
        return onModEvent(type, cb, modId);
      },
      publish(type, data) {
        return api.publishModEvent(modId, type, data).catch((error) => console.error(error));
      },
      log: (...args) => console.log(`[mod:${modId}]`, ...args),
    },
    ui,
  };
}

// ---------------------------------------------------------------------------
// Loader
// ---------------------------------------------------------------------------

function removeStyleLinks(records) {
  for (const link of records) {
    try {
      link.remove();
    } catch {
      /* ignore */
    }
  }
}

async function loadOneMod(mod) {
  const facade = createFacade(mod);
  const record = { cleanups: [], styles: [], module: null, info: mod };
  loadedMods.set(mod.id, record);
  for (const href of mod.styles || []) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = `${href}?v=${encodeURIComponent(mod.version)}&t=${Date.now()}`;
    link.dataset.modStyle = `mod:${mod.id}:style`;
    document.head.appendChild(link);
    record.styles.push(link);
  }
  if (!mod.frontend) return;
  try {
    const url = `${mod.frontend}?v=${encodeURIComponent(mod.version)}&t=${Date.now()}`;
    const module = await import(url);
    record.module = module;
    const activate = module.default || module.activate || module.setup;
    if (typeof activate !== "function") throw new Error("client.js 需要 export default function activate(MusicDG, info)");
    const cleanup = await activate(facade, mod);
    if (typeof cleanup === "function") record.cleanups.push(cleanup);
  } catch (error) {
    console.error(`[MusicDG] mod ${mod.id} load failed`, error);
    toast(`Mod「${mod.name || mod.id}」加载失败`, "error", 3200);
    await unloadMod(mod.id);
  }
}

async function unloadMod(modId) {
  const record = loadedMods.get(modId);
  if (record) {
    for (const cleanup of record.cleanups.reverse()) {
      try {
        await cleanup();
      } catch (error) {
        console.error(`[MusicDG] mod ${modId} cleanup failed`, error);
      }
    }
    removeStyleLinks(record.styles);
    loadedMods.delete(modId);
  }
  closeModWindows(modId);
  ext.removeModExtensions(modId);
}

export async function unloadAllMods() {
  for (const id of [...loadedMods.keys()]) {
    await unloadMod(id);
  }
  ext.removeModExtensions("");
}

export async function refreshMods() {
  modsInfo = await api.mods();
  state.mods = modsInfo.mods;
  state.modsInfo = modsInfo;
  emit("mods:changed", modsInfo);
  return modsInfo;
}

export async function applyMods() {
  await unloadAllMods();
  const info = await refreshMods();
  ensureEventStream();
  for (const mod of info.mods) {
    if (mod.enabled && mod.frontend) {
      await loadOneMod(mod);
    }
  }
  emit("extensions:changed");
  emit("mods:changed", modsInfo);
}

export async function initMods() {
  ensureEventStream();
  try {
    await applyMods();
  } catch (error) {
    console.error("[MusicDG] mod init failed", error);
  }
}

export async function setModEnabled(modId, enabled, { confirm = false } = {}) {
  await api.setModEnabled(modId, enabled, confirm);
  await applyMods();
}

export async function reloadMod(modId) {
  await api.reloadMod(modId);
  await applyMods();
}

export async function reloadAllMods() {
  await api.reloadAllMods();
  await applyMods();
}

export async function scanMods() {
  await api.scanMods();
  await applyMods();
}

export async function openModsDirectory() {
  return api.openModsDir();
}

export function getModsInfo() {
  return modsInfo;
}

export function getLoadedModIds() {
  return [...loadedMods.keys()];
}
