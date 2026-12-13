// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
// Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

// Library views: favorites, recently played and playlist detail.

import { api } from "../api.js";
import { playFromList } from "../actions.js";
import { emit, on, state } from "../state.js";
import { markCurrentTrack, renderTrackList, setTrackListData } from "../tracklist.js";
import { escapeHtml, formatDate, icon, openModal, toast } from "../util.js";

let host = null;
let current = { type: "favorites", id: null };
let songs = [];
let unsubscribers = [];

export function mountLibraryView(container, { type = "favorites", id = null } = {}) {
  host = container;
  current = { type, id };
  unsubscribers.forEach((fn) => fn());
  unsubscribers = [
    on("favorites:changed", () => {
      if (current.type === "favorites") load();
    }),
    on("history:changed", () => {
      if (current.type === "history") render();
    }),
  ];
  container.innerHTML = `<section class="view view-library"><div class="page-head" data-head></div><div class="library-body" data-body></div></section>`;
  load();
}

export function unmountLibraryView() {
  unsubscribers.forEach((fn) => fn());
  unsubscribers = [];
  host = null;
}

async function load() {
  if (!host) return;
  const body = host.querySelector("[data-body]");
  const head = host.querySelector("[data-head]");
  body.innerHTML = `<div class="loading-block"><span class="spinner"></span> 正在读取…</div>`;
  try {
    if (current.type === "favorites") {
      const data = await api.favorites();
      songs = data.items;
      renderHead(head, "heart", "我的收藏", `${songs.length} 首歌曲`, [
        { label: "播放全部", icon: "play", primary: true, onClick: () => songs.length && playFromList(songs, 0) },
      ]);
    } else if (current.type === "history") {
      const data = await api.history();
      songs = data.items;
      state.history = songs;
      renderHead(head, "history", "最近播放", `${songs.length} 条记录`, [
        { label: "播放全部", icon: "play", primary: true, onClick: () => songs.length && playFromList(songs, 0) },
        {
          label: "清空历史",
          icon: "trash",
          onClick: async () => {
            await api.clearHistory();
            state.history = [];
            songs = [];
            toast("已清空播放历史", "success");
            render();
          },
        },
      ]);
    } else {
      const data = await api.playlist(current.id);
      songs = data.items;
      const playlist = data.playlist;
      renderHead(head, "playlist", playlist.name, `${songs.length} 首歌曲 · 创建于 ${formatDate(playlist.created_at)}`, [
        { label: "播放全部", icon: "play", primary: true, onClick: () => songs.length && playFromList(songs, 0) },
        {
          label: "重命名",
          icon: "edit",
          onClick: () => renamePlaylist(playlist),
        },
        {
          label: "删除歌单",
          icon: "trash",
          onClick: () => deletePlaylist(playlist),
        },
      ]);
    }
    render();
  } catch (error) {
    body.innerHTML = `<div class="empty-state">${icon("alert")}<h3>读取失败</h3><p>${escapeHtml(
      error.message || ""
    )}</p></div>`;
  }
}

function renderHead(head, iconName, title, subtitle, actions = []) {
  head.innerHTML = `
    <div class="page-title">
      <span class="page-icon">${icon(iconName)}</span>
      <div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(subtitle)}</p></div>
    </div>
    <div class="page-actions">
      ${actions
        .map(
          (action, index) =>
            `<button class="btn ${action.primary ? "btn-primary" : "btn-ghost"}" data-head-action="${index}">${icon(
              action.icon
            )} ${escapeHtml(action.label)}</button>`
        )
        .join("")}
    </div>`;
  head.querySelectorAll("[data-head-action]").forEach((btn) => {
    btn.addEventListener("click", () => actions[Number(btn.dataset.headAction)]?.onClick?.());
  });
}

function render() {
  if (!host) return;
  const body = host.querySelector("[data-body]");
  if (!songs.length) {
    body.innerHTML = emptyState();
    body.querySelector("[data-go-search]")?.addEventListener("click", () => emit("navigate", { view: "search" }));
    return;
  }
  renderTrackList(body, songs, {
    list: songs,
    showIndex: true,
    contextName: `library-${current.type}`,
    emptyTitle: "还没有内容",
    emptyText: "去搜索并收藏喜欢的歌曲",
  });
  setTrackListData(body, songs);
  markCurrentTrack(body);
  if (current.type === "playlist") {
    injectRemoveButtons(body);
  }
}

function injectRemoveButtons(container) {
  container.querySelectorAll(".track").forEach((row) => {
    const actions = row.querySelector(".track-actions");
    if (!actions || actions.querySelector("[data-remove]")) return;
    const btn = document.createElement("button");
    btn.className = "icon-btn";
    btn.dataset.remove = "1";
    btn.title = "从歌单移除";
    btn.innerHTML = icon("x");
    actions.prepend(btn);
  });
  if (container.dataset.removeBound === "1") return;
  container.dataset.removeBound = "1";  container.addEventListener(
    "click",
    async (event) => {
      const btn = event.target.closest("[data-remove]");
      if (!btn) return;
      event.preventDefault();
      event.stopPropagation();
      const row = btn.closest(".track");
      const index = Number(row.dataset.index);
      const song = songs[index];
      if (!song) return;
      try {
        await api.removeFromPlaylist(current.id, song.id);
        songs.splice(index, 1);
        toast("已从歌单移除", "success", 1400);
        render();
      } catch (error) {
        toast(error.message || "移除失败", "error");
      }
    },
    true
  );
}

function emptyState() {
  const messages = {
    favorites: ["heart", "还没有收藏", "点一下歌曲旁的爱心，喜欢的声音就会留在这里"],
    history: ["history", "还没有播放记录", "播放过的歌曲会自动出现在这里"],
    playlist: ["playlist", "歌单是空的", "在歌曲菜单中选择「添加到歌单」"],
  };
  const [iconName, title, text] = messages[current.type] || messages.favorites;
  return `<div class="empty-state">${icon(iconName)}<h3>${escapeHtml(title)}</h3><p>${escapeHtml(
    text
  )}</p><button class="btn btn-primary" data-go-search>${icon("search")} 去搜索音乐</button></div>`;
}

function renamePlaylist(playlist) {
  const body = document.createElement("div");
  body.innerHTML = `<label class="field"><span>歌单名称</span><input class="input" value="${escapeHtml(
    playlist.name
  )}" maxlength="60"></label>`;
  const modal = openModal({
    title: "重命名歌单",
    body,
    actions: [
      { label: "取消" },
      {
        label: "保存",
        primary: true,
        onClick: async () => {
          const name = body.querySelector("input").value.trim();
          if (!name) return false;
          await api.renamePlaylist(playlist.id, name);
          toast("已重命名", "success");
          emit("playlists:changed");
          load();
        },
      },
    ],
  });
  modal.panel.querySelector("input")?.select();
}

function deletePlaylist(playlist) {
  openModal({
    title: "删除歌单",
    body: `<p class="confirm-text">确定删除「${escapeHtml(playlist.name)}」吗？歌单内的歌曲不会被删除。</p>`,
    actions: [
      { label: "取消" },
      {
        label: "删除",
        danger: true,
        onClick: async () => {
          await api.deletePlaylist(playlist.id);
          toast("歌单已删除", "success");
          emit("playlists:changed");
          emit("navigate", { view: "playlists" });
        },
      },
    ],
  });
}
