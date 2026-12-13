// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
// Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

// High-level user actions shared by every view.

import { api } from "./api.js";
import { listContextMenuItems } from "./extensions.js";
import { emit, isFavorite, state } from "./state.js";
import { enqueue, playSong } from "./player.js";
import { closeModal, escapeHtml, icon, openModal, toast } from "./util.js";

export async function playFromList(list, index) {
  await playSong(list[index], { list, index });
}

export async function toggleFavorite(song) {
  if (!song?.id) return;
  const currently = isFavorite(song.id);
  try {
    if (currently) {
      await api.removeFavorite(song.id);
      state.favorites.delete(song.id);
      toast("已取消收藏", "info", 1400);
    } else {
      await api.addFavorite(song);
      state.favorites.set(song.id, song);
      toast("已收藏到「我的收藏」", "success", 1600);
    }
    emit("favorites:changed");
  } catch (error) {
    toast(error.message || "操作失败", "error");
  }
}

export async function downloadSong(song) {
  if (!song?.id) return;
  try {
    let task = null;
    try {
      const result = await api.createDownload(song);
      task = result.task;
    } catch (error) {
      if (error.code === "needs_resolve") {
        toast("正在重新解析下载直链…", "info");
        const resolved = await api.ensureSong(song);
        const retry = await api.createDownload({ ...resolved.song, id: resolved.song.id });
        task = retry.task;
      } else {
        throw error;
      }
    }
    if (task) {
      toast(`开始下载：${task.title}`, "success", 2200);
      emit("downloads:refresh");
    }
  } catch (error) {
    toast(error.message || "无法开始下载", "error");
  }
}

export async function addToPlaylistFlow(song) {
  if (!song?.id) return;
  let playlists = [];
  try {
    playlists = (await api.playlists()).items;
  } catch (error) {
    toast(error.message || "无法读取歌单", "error");
    return;
  }
  const listHtml = playlists.length
    ? playlists
        .map(
          (pl) => `<button class="pick-row" data-playlist="${escapeHtml(pl.id)}">
            <span class="pick-icon">${icon("playlist")}</span>
            <span class="pick-main"><strong>${escapeHtml(pl.name)}</strong><small>${pl.count} 首歌曲</small></span>
            ${icon("plus", "pick-action")}
          </button>`
        )
        .join("")
    : `<div class="empty-inline">${icon("playlist")}<p>还没有歌单，先创建一个吧</p></div>`;
  const { panel } = openModal({
    title: "添加到歌单",
    body: `
      <div class="pick-song">${icon("music")}<div><strong>${escapeHtml(song.title)}</strong><small>${escapeHtml(
      song.singers
    )}</small></div></div>
      <div class="pick-list">${listHtml}</div>
      <div class="inline-create">
        <input class="input" id="new-playlist-name" placeholder="新建歌单名称" maxlength="60">
        <button class="btn btn-primary" id="new-playlist-btn">${icon("plus")} 新建</button>
      </div>`,
    wide: false,
  });
  panel.querySelectorAll("[data-playlist]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await api.addToPlaylist(btn.dataset.playlist, song);
        toast("已添加到歌单", "success", 1600);
        closeModal();
        emit("playlists:changed");
      } catch (error) {
        toast(error.message || "添加失败", "error");
      }
    });
  });
  panel.querySelector("#new-playlist-btn").addEventListener("click", async () => {
    const input = panel.querySelector("#new-playlist-name");
    const name = input.value.trim();
    if (!name) {
      input.focus();
      return;
    }
    try {
      const created = await api.createPlaylist(name);
      await api.addToPlaylist(created.playlist.id, song);
      toast(`已创建「${name}」并添加歌曲`, "success", 2000);
      closeModal();
      emit("playlists:changed");
    } catch (error) {
      toast(error.message || "创建失败", "error");
    }
  });
}

export function showSongMenu(event, song, context = {}) {
  event.preventDefault();
  const menu = [
    { label: "立即播放", icon: "play", onClick: () => (context.list ? playFromList(context.list, context.index) : playSong(song)) },
    { label: "下一首播放", icon: "next", onClick: () => enqueue(song, { next: true }) },
    { label: "加入播放队列", icon: "queue", onClick: () => enqueue(song) },
    { separator: true },
    {
      label: isFavorite(song.id) ? "取消收藏" : "收藏到我的收藏",
      icon: "heart",
      onClick: () => toggleFavorite(song),
    },
    { label: "下载到本地", icon: "download", onClick: () => downloadSong(song) },
    { label: "添加到歌单…", icon: "plus", onClick: () => addToPlaylistFlow(song) },
    { separator: true },
    { label: "歌曲信息", icon: "info", onClick: () => showSongInfo(song) },
    {
      label: "复制歌曲名",
      icon: "external",
      onClick: async () => {
        try {
          await navigator.clipboard.writeText(`${song.title} - ${song.singers}`);
          toast("已复制", "success", 1200);
        } catch {
          toast("复制失败", "error");
        }
      },
    },
  ];
  const extra = listContextMenuItems().map((item) => ({
    label: item.label || item.id,
    icon: item.icon || "sparkles",
    onClick: () => {
      try {
        item.onClick?.(song, { list: context.list, index: context.index });
      } catch (error) {
        console.error("[MusicDG] mod context menu failed", error);
        toast("扩展操作失败", "error");
      }
    },
  }));
  if (extra.length) menu.push({ separator: true }, ...extra);
  import("./util.js").then(({ showContextMenu }) => showContextMenu(event.clientX, event.clientY, menu));
}

export function showSongInfo(song) {
  const rows = [
    ["歌曲", song.title],
    ["歌手", song.singers],
    ["专辑", song.album || "—"],
    ["来源", `${song.source_label} (${song.source})`],
    ["音质", `${song.quality} · ${song.ext?.toUpperCase() || "—"}`],
    ["大小", song.file_size || "—"],
    ["时长", song.duration || "—"],
    ["标识", song.identifier || "—"],
    ["播放地址", song.protocol === "HLS" ? "HLS 流媒体（自动转码）" : "HTTP 直链（后端代理）"],
  ];
  openModal({
    title: "歌曲信息",
    body: `<div class="info-cover">${song.cover ? `<img src="${escapeHtml(song.cover)}" alt="">` : icon("music")}</div>
      <dl class="info-list">${rows
        .map(
          ([key, value]) =>
            `<div><dt>${escapeHtml(key)}</dt><dd>${escapeHtml(String(value ?? "—"))}</dd></div>`
        )
        .join("")}</dl>`,
    actions: [{ label: "关闭" }],
  });
}

