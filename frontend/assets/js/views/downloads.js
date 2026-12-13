// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
// Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

// Downloads view: live progress, speed, cancel / retry / open.

import { api } from "../api.js";
import { emit, on, state } from "../state.js";
import {
  coverMarkup,
  escapeHtml,
  formatBytes,
  formatEta,
  formatSpeed,
  icon,
  toast,
} from "../util.js";

let host = null;
let pollTimer = null;
let unsubscribers = [];
let lastTasks = [];

export function mountDownloadsView(container) {
  host = container;
  container.innerHTML = `
    <section class="view view-downloads">
      <div class="page-head" data-head></div>
      <div class="download-body" data-body></div>
    </section>`;
  unsubscribers.forEach((fn) => fn());
  unsubscribers = [on("downloads:refresh", () => refresh())];
  refresh();
  startPolling();
}

export function unmountDownloadsView() {
  stopPolling();
  unsubscribers.forEach((fn) => fn());
  unsubscribers = [];
  host = null;
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(refresh, 1000);
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}

async function refresh() {
  if (!host) return;
  try {
    const data = await api.downloads();
    lastTasks = data.tasks;
    state.downloads = data.tasks;
    renderHead(data);
    renderTasks(data);
    if (!data.tasks.some((task) => ["downloading", "waiting"].includes(task.status))) {
      stopPolling();
      pollTimer = setInterval(refresh, 4000);
    }
  } catch (error) {
    if (state.networkError === error.message) return;
    state.networkError = error.message;
    host.querySelector("[data-body]").innerHTML = `<div class="empty-state">${icon(
      "alert"
    )}<h3>无法读取下载任务</h3><p>${escapeHtml(error.message || "")}</p></div>`;
  }
}

function renderHead(data) {
  const head = host.querySelector("[data-head]");
  const active = data.tasks.filter((task) => ["downloading", "waiting"].includes(task.status)).length;
  const done = data.tasks.filter((task) => task.status === "completed").length;
  head.innerHTML = `
    <div class="page-title">
      <span class="page-icon">${icon("download")}</span>
      <div><h1>下载管理</h1><p>${done} 个已完成${active ? ` · ${active} 个进行中` : ""}</p></div>
    </div>
    <div class="page-actions">
      <button class="btn btn-ghost" data-scan-dir>${icon("refresh")} 扫描下载目录</button>
      <button class="btn btn-ghost" data-open-dir>${icon("folder")} 打开下载目录</button>
    </div>`;
  head.querySelector("[data-open-dir]").addEventListener("click", async () => {
    try {
      await api.openDownloadDir();
    } catch (error) {
      toast(error.message || "无法打开目录", "error");
    }
  });
  head.querySelector("[data-scan-dir]").addEventListener("click", async () => {
    try {
      const result = await api.scanDownloads();
      toast(result.added ? `已导入 ${result.added} 个本地文件` : "没有发现新的音频文件", result.added ? "success" : "info");
      await refresh();
      startPolling();
    } catch (error) {
      toast(error.message || "扫描失败", "error");
    }
  });
}

function renderTasks(data) {
  const body = host.querySelector("[data-body]");
  if (!data.tasks.length) {
    body.innerHTML = `<div class="empty-state">${icon("download")}<h3>还没有下载任务</h3><p>在歌曲菜单中点击下载，任务会出现在这里</p><p class="muted">保存目录：${escapeHtml(
      data.download_dir
    )}</p></div>`;
    return;
  }
  const sorted = [...data.tasks].sort((a, b) => {
    const weight = (task) =>
      task.status === "downloading" ? 0 : task.status === "waiting" ? 1 : task.status === "completed" ? 3 : 2;
    return weight(a) - weight(b) || b.created_at - a.created_at;
  });
  body.innerHTML = `<div class="download-list">${sorted.map(taskHtml).join("")}</div>`;
  body.querySelectorAll("[data-task-action]").forEach((btn) => {
    btn.addEventListener("click", () => taskAction(btn.dataset.taskAction, btn.dataset.taskId));
  });
}

function taskHtml(task) {
  const progress = task.total > 0 ? Math.min(100, (task.downloaded / task.total) * 100) : task.status === "completed" ? 100 : 0;
  const statusMap = {
    downloading: ["正在下载", "is-active"],
    waiting: ["排队中", "is-waiting"],
    completed: ["已完成", "is-done"],
    error: ["下载失败", "is-error"],
    cancelled: ["已取消", "is-cancelled"],
    interrupted: ["已中断", "is-error"],
  };
  const [label, cls] = statusMap[task.status] || [task.status, ""];
  const actions = [];
  if (task.status === "downloading" || task.status === "waiting") {
    actions.push(`<button class="btn btn-ghost btn-sm" data-task-action="cancel" data-task-id="${task.id}">取消</button>`);
  } else if (task.status === "completed") {
    actions.push(`<button class="btn btn-ghost btn-sm" data-task-action="reveal" data-task-id="${task.id}">${icon("folder")} 打开位置</button>`);
  } else {
    actions.push(`<button class="btn btn-ghost btn-sm" data-task-action="retry" data-task-id="${task.id}">${icon("refresh")} 重试</button>`);
  }
  actions.push(`<button class="icon-btn" data-task-action="remove" data-task-id="${task.id}" title="移除记录">${icon("trash")}</button>`);
  return `
  <article class="download-card ${cls}">
    ${coverMarkup(task, "cover cover-md")}
    <div class="download-main">
      <div class="download-title">${escapeHtml(task.title)}<span class="badge">${escapeHtml(task.quality || task.ext.toUpperCase())}</span></div>
      <div class="download-sub">${escapeHtml(task.singers)} · ${escapeHtml(task.source_label)}</div>
      <div class="progress ${task.total ? "" : "is-indeterminate"}">
        <div class="progress-fill" style="width:${progress.toFixed(1)}%"></div>
      </div>
      <div class="download-stats">
        <span class="status-label ${cls}">${label}</span>
        <span>${formatBytes(task.downloaded)}${task.total ? ` / ${formatBytes(task.total)}` : ""}</span>
        ${task.status === "downloading" && task.speed ? `<span>${formatSpeed(task.speed)}</span>` : ""}
        ${task.status === "downloading" && task.eta ? `<span>剩余 ${formatEta(task.eta)}</span>` : ""}
        ${task.error ? `<span class="error-text" title="${escapeHtml(task.error)}">${escapeHtml(task.error)}</span>` : ""}
      </div>
    </div>
    <div class="download-actions">${actions.join("")}</div>
  </article>`;
}

async function taskAction(action, id) {
  try {
    if (action === "cancel") {
      await api.cancelDownload(id);
      toast("已取消下载", "info");
    } else if (action === "retry") {
      await api.retryDownload(id);
      toast("已重新加入下载队列", "success");
      startPolling();
    } else if (action === "remove") {
      await api.removeDownload(id);
      toast("已移除下载记录", "info");
    } else if (action === "reveal") {
      await api.revealDownload(id);
    }
    await refresh();
    emit("downloads:changed");
  } catch (error) {
    toast(error.message || "操作失败", "error");
  }
}

export function downloadsBadgeCount() {
  return state.downloads.filter((task) => ["downloading", "waiting"].includes(task.status)).length;
}
