// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
// Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

// Playlist overview grid.

import { api } from "../api.js";
import { emit, state } from "../state.js";
import { coverMarkup, escapeHtml, icon, openModal, showContextMenu, toast } from "../util.js";

let host = null;

export async function mountPlaylistsView(container) {
  host = container;
  container.innerHTML = `<section class="view view-playlists"><div class="page-head" data-head></div><div class="playlists-body" data-body><div class="loading-block"><span class="spinner"></span> 正在读取…</div></div></section>`;
  await load();
}

export function unmountPlaylistsView() {
  host = null;
}

async function load() {
  if (!host) return;
  try {
    const data = await api.playlists();
    state.playlists = data.items;
    renderHead();
    renderGrid(data.items);
  } catch (error) {
    host.querySelector("[data-body]").innerHTML = `<div class="empty-state">${icon("alert")}<h3>读取失败</h3><p>${escapeHtml(
      error.message || ""
    )}</p></div>`;
  }
}

function renderHead() {
  const head = host.querySelector("[data-head]");
  head.innerHTML = `
    <div class="page-title"><span class="page-icon">${icon("playlist")}</span><div><h1>我的歌单</h1><p>${state.playlists.length} 个歌单</p></div></div>
    <div class="page-actions"><button class="btn btn-primary" data-new-playlist>${icon("plus")} 新建歌单</button></div>`;
  head.querySelector("[data-new-playlist]").addEventListener("click", newPlaylistFlow);
}

function renderGrid(items) {
  const body = host.querySelector("[data-body]");
  if (!items.length) {
    body.innerHTML = `<div class="empty-state">${icon("playlist")}<h3>还没有歌单</h3><p>把喜欢的歌曲按心情或场景整理起来</p><button class="btn btn-primary" data-empty-new>${icon(
      "plus"
    )} 新建第一个歌单</button></div>`;
    body.querySelector("[data-empty-new]").addEventListener("click", newPlaylistFlow);
    return;
  }
  body.innerHTML = `<div class="playlist-grid">${items
    .map(
      (pl) => `
      <article class="playlist-card" data-playlist="${escapeHtml(pl.id)}" tabindex="0">
        <div class="playlist-art">
          ${icon("playlist")}
          <span class="playlist-count">${pl.count} 首</span>
        </div>
        <div class="playlist-info">
          <h3>${escapeHtml(pl.name)}</h3>
          <p>${pl.count ? "点击查看歌单" : "空歌单"}</p>
        </div>
        <button class="icon-btn playlist-more" data-more="${escapeHtml(pl.id)}" aria-label="更多">${icon("more")}</button>
      </article>`
    )
    .join("")}</div>`;

  body.querySelectorAll(".playlist-card").forEach((card) => {
    card.addEventListener("click", (event) => {
      if (event.target.closest("[data-more]")) return;
      emit("navigate", { view: "playlist", id: card.dataset.playlist });
    });
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter") emit("navigate", { view: "playlist", id: card.dataset.playlist });
    });
  });
  body.querySelectorAll("[data-more]").forEach((btn) => {
    btn.addEventListener("click", (event) => {
      event.stopPropagation();
      const id = btn.dataset.more;
      const playlist = items.find((pl) => pl.id === id);
      if (!playlist) return;
      const rect = btn.getBoundingClientRect();
      showContextMenu(rect.left, rect.bottom + 4, [
        { label: "打开歌单", icon: "playlist", onClick: () => emit("navigate", { view: "playlist", id }) },
        { label: "重命名", icon: "edit", onClick: () => renameFlow(playlist) },
        { separator: true },
        { label: "删除歌单", icon: "trash", danger: true, onClick: () => deleteFlow(playlist) },
      ]);
    });
  });
}

function newPlaylistFlow() {
  const body = document.createElement("div");
  body.innerHTML = `<label class="field"><span>歌单名称</span><input class="input" placeholder="例如：深夜循环" maxlength="60"></label>`;
  const modal = openModal({
    title: "新建歌单",
    body,
    actions: [
      { label: "取消" },
      {
        label: "创建",
        primary: true,
        onClick: async () => {
          const input = body.querySelector("input");
          const name = input.value.trim();
          if (!name) {
            input.focus();
            return false;
          }
          try {
            const created = await api.createPlaylist(name);
            toast(`已创建「${created.playlist.name}」`, "success");
            emit("playlists:changed");
            await load();
          } catch (error) {
            toast(error.message || "创建失败", "error");
          }
        },
      },
    ],
  });
  modal.panel.querySelector("input")?.focus();
}

function renameFlow(playlist) {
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
          await load();
        },
      },
    ],
  });
  modal.panel.querySelector("input")?.select();
}

function deleteFlow(playlist) {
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
          await load();
        },
      },
    ],
  });
}

export async function refreshPlaylists() {
  if (host) await load();
}
