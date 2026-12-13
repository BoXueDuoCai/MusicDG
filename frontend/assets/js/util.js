// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
// Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

// Small shared helpers: icons, formatting, toasts, modals, context menu.

const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>',
  heart: '<path d="M20.8 5.6a5.5 5.5 0 0 0-7.8 0L12 6.6l-1-1a5.5 5.5 0 1 0-7.8 7.8l8.8 8.8 8.8-8.8a5.5 5.5 0 0 0 0-7.8Z"/>',
  playlist: '<path d="M4 6h11M4 11h11M4 16h7"/><circle cx="18" cy="16" r="3"/><path d="M21 16V7l-3 1"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 19h16"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 7v5l3.5 2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/>',
  moon: '<path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.6 6.6 0 0 0 9.8 9.8Z"/>',
  play: '<path d="M7 4.5v15l13-7.5Z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/>',
  prev: '<path d="M19 5v14L8 12Z" fill="currentColor" stroke="none"/><rect x="4" y="5" width="2.4" height="14" rx="1" fill="currentColor" stroke="none"/>',
  next: '<path d="M5 5v14l11-7Z" fill="currentColor" stroke="none"/><rect x="17.6" y="5" width="2.4" height="14" rx="1" fill="currentColor" stroke="none"/>',
  shuffle: '<path d="M16 3h5v5"/><path d="M4 20 21 3"/><path d="M21 16v5h-5"/><path d="m15 15 6 6"/><path d="m4 4 5 5"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
  repeatOne: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/><path d="M11 10.5 12.5 9.5V15"/>',
  volume: '<path d="M11 5 6 9H3v6h3l5 4Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>',
  volumeX: '<path d="M11 5 6 9H3v6h3l5 4Z"/><path d="m16 9 5 6M21 9l-5 6"/>',
  lyrics: '<path d="M4 5h16v11H9l-5 4Z"/><path d="M8 9h8M8 12h5"/>',
  queue: '<path d="M4 6h16M4 12h16M4 18h10"/><path d="m17 16 4 3-4 3Z" fill="currentColor" stroke="none"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronRight: '<path d="m9 6 6 6-6 6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  trash: '<path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/>',
  external: '<path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M20 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h5"/>',
  sparkles: '<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z"/><path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8Z"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  headphones: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><path d="M4 14h3v6H5a1 1 0 0 1-1-1Z"/><path d="M20 14h-3v6h2a1 1 0 0 0 1-1Z"/>',
  arrowLeft: '<path d="M19 12H5"/><path d="m12 5-7 7 7 7"/>',
  arrowRight: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  alert: '<path d="M12 3 2 21h20Z"/><path d="M12 9v5M12 18h.01"/>',
  wifiOff: '<path d="m2 2 20 20"/><path d="M8.5 8.5A11 11 0 0 1 21 9"/><path d="M5 12.5A16 16 0 0 1 8 11"/><path d="M2 9a20 20 0 0 1 4-2"/><path d="M12 20h.01"/>',
  disc: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
};

export function icon(name, cls = "") {
  const body = ICONS[name] || ICONS.music;
  return `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const s = Math.floor(seconds % 60);
  const m = Math.floor(seconds / 60) % 60;
  const h = Math.floor(seconds / 3600);
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let n = value;
  while (n >= 1024 && idx < units.length - 1) {
    n /= 1024;
    idx++;
  }
  return `${n >= 100 ? n.toFixed(0) : n.toFixed(1)} ${units[idx]}`;
}

export function formatSpeed(bytesPerSecond) {
  const v = Number(bytesPerSecond) || 0;
  if (v < 1024) return `${v.toFixed(0)} B/s`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(0)} KB/s`;
  return `${(v / 1024 / 1024).toFixed(1)} MB/s`;
}

export function formatEta(seconds) {
  const v = Number(seconds) || 0;
  if (v <= 0) return "";
  if (v < 60) return `${Math.round(v)} 秒`;
  return `${Math.floor(v / 60)} 分 ${Math.round(v % 60)} 秒`;
}

export function formatDate(ts) {
  if (!ts) return "";
  const date = new Date(ts * 1000);
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) return `今天 ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export function debounce(fn, wait = 250) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

export function normalize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[\s\-_/\\()（）[\]【】·,，.。!！?？'":：;；]+/g, "");
}

let toastRoot = null;
export function toast(message, type = "info", duration = 2600) {
  if (!toastRoot) toastRoot = document.getElementById("toast-root");
  if (!toastRoot) return;
  const node = document.createElement("div");
  node.className = `toast toast-${type}`;
  const glyph = type === "success" ? icon("check") : type === "error" ? icon("alert") : icon("info");
  node.innerHTML = `${glyph}<span>${escapeHtml(message)}</span>`;
  toastRoot.appendChild(node);
  requestAnimationFrame(() => node.classList.add("is-visible"));
  setTimeout(() => {
    node.classList.remove("is-visible");
    setTimeout(() => node.remove(), 260);
  }, duration);
}

let activeModal = null;
export function openModal({ title = "", body = "", actions = [], wide = false, onClose = null }) {
  closeModal();
  const root = document.getElementById("modal-root");
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  const panel = document.createElement("div");
  panel.className = `modal ${wide ? "modal-wide" : ""}`;
  panel.innerHTML = `
    <header class="modal-head">
      <h2>${escapeHtml(title)}</h2>
      <button class="icon-btn" data-close aria-label="关闭">${icon("x")}</button>
    </header>
    <div class="modal-body"></div>
    <footer class="modal-foot"></footer>`;
  const bodyEl = panel.querySelector(".modal-body");
  if (typeof body === "string") bodyEl.innerHTML = body;
  else if (body instanceof Node) bodyEl.appendChild(body);
  const foot = panel.querySelector(".modal-foot");
  if (!actions.length) foot.remove();
  for (const action of actions) {
    const btn = document.createElement("button");
    btn.className = `btn ${action.primary ? "btn-primary" : action.danger ? "btn-danger" : "btn-ghost"}`;
    btn.textContent = action.label;
    btn.addEventListener("click", async () => {
      const result = action.onClick ? await action.onClick(panel) : undefined;
      if (result !== false) closeModal();
    });
    foot.appendChild(btn);
  }
  overlay.appendChild(panel);
  root.appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.add("is-visible"));

  const onKey = (event) => {
    if (event.key === "Escape") closeModal();
  };
  document.addEventListener("keydown", onKey);

  overlay.addEventListener("mousedown", (event) => {
    if (event.target === overlay) closeModal();
  });
  panel.querySelector("[data-close]").addEventListener("click", () => closeModal());
  activeModal = { overlay, panel, onKey, onClose };
  setTimeout(() => panel.querySelector("input,button,select,textarea")?.focus(), 60);
  return { panel, close: closeModal };
}

export function closeModal() {
  if (!activeModal) return;
  const { overlay, onKey, onClose } = activeModal;
  activeModal = null;
  document.removeEventListener("keydown", onKey);
  overlay.classList.remove("is-visible");
  setTimeout(() => overlay.remove(), 180);
  onClose?.();
}

let contextEl = null;
let contextDown = null;
export function showContextMenu(x, y, items) {
  hideContextMenu();
  const root = document.getElementById("context-root");
  const el = document.createElement("div");
  el.className = "context-menu";
  el.innerHTML = items
    .map(
      (item, idx) =>
        item.separator
          ? '<div class="context-sep"></div>'
          : `<button data-idx="${idx}" class="${item.danger ? "danger" : ""}" ${
              item.disabled ? "disabled" : ""
            }>${item.icon ? icon(item.icon) : ""}<span>${escapeHtml(item.label)}</span>${
              item.hint ? `<kbd>${escapeHtml(item.hint)}</kbd>` : ""
            }</button>`
    )
    .join("");
  el.addEventListener("click", (event) => {
    const btn = event.target.closest("button[data-idx]");
    if (!btn) return;
    const item = items[Number(btn.dataset.idx)];
    hideContextMenu();
    item?.onClick?.();
  });
  root.appendChild(el);
  const rect = el.getBoundingClientRect();
  const left = Math.min(x, window.innerWidth - rect.width - 12);
  const top = Math.min(y, window.innerHeight - rect.height - 12);
  el.style.left = `${Math.max(8, left)}px`;
  el.style.top = `${Math.max(8, top)}px`;
  contextEl = el;
  contextDown = (event) => {
    if (event.target.closest(".context-menu")) return;
    hideContextMenu();
  };
  document.addEventListener("mousedown", contextDown, true);
  window.addEventListener("scroll", hideContextMenu, { once: true, capture: true });
}

export function hideContextMenu() {
  contextEl?.remove();
  contextEl = null;
  if (contextDown) {
    document.removeEventListener("mousedown", contextDown, true);
    contextDown = null;
  }
}

export function coverMarkup(song, className = "cover") {
  const src = song?.cover || "";
  const hue = hashHue(song?.title || "music");
  const img = src
    ? `<img src="${escapeHtml(src)}" alt="" loading="lazy" onerror="this.remove()">`
    : "";
  return `<div class="${className}" style="--cover-hue:${hue}">${img}<span class="cover-glyph">${icon("music")}</span></div>`;
}

export function hashHue(text) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) % 360;
  return hash;
}

export function qualityClass(quality = "") {
  const q = String(quality).toLowerCase();
  if (q === "sq" || q === "hi-res") return "quality-lossless";
  if (q === "aac") return "quality-aac";
  return "quality-lossy";
}

export function isTypingTarget(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}
