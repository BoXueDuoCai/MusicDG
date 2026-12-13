// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
// Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

// Shared track list renderer used by search, favorites, playlists and history.

import { addToPlaylistFlow, downloadSong, playFromList, showSongMenu, toggleFavorite } from "./actions.js";
import { isFavorite, state } from "./state.js";
import { coverMarkup, escapeHtml, formatBytes, formatTime, icon, qualityClass } from "./util.js";

export function trackRowHtml(song, index, { showIndex = true, currentId = null, extraBadge = "" } = {}) {
  const active = currentId && song.id === currentId;
  const favorite = isFavorite(song.id);
  const badges = [];
  if (song.preview) badges.push('<span class="badge badge-preview">试听</span>');
  if (song.episode_count > 1) badges.push(`<span class="badge">${song.episode_count} 集</span>`);
  if (song.protocol === "HLS") badges.push('<span class="badge">HLS</span>');
  if (extraBadge) badges.push(extraBadge);
  return `
  <div class="track ${active ? "is-current" : ""}" data-id="${escapeHtml(song.id)}" data-index="${index}" role="button" tabindex="0">
    <div class="track-index">
      <span class="track-num">${showIndex ? index + 1 : icon("music")}</span>
      <button class="track-play" aria-label="播放">${icon(active && state.playing ? "pause" : "play")}</button>
    </div>
    ${coverMarkup(song, "cover cover-sm")}
    <div class="track-meta">
      <div class="track-title">${escapeHtml(song.title)}${badges.join("")}</div>
      <div class="track-sub">
        <span class="track-singer">${escapeHtml(song.singers)}</span>
        ${song.album ? `<span class="dot">·</span><span class="track-album">${escapeHtml(song.album)}</span>` : ""}
      </div>
    </div>
    <div class="track-source"><span class="source-pill" title="${escapeHtml(song.source_label)}">${escapeHtml(
    song.source_label
  )}</span></div>
    <div class="track-quality"><span class="quality ${qualityClass(song.quality)}">${escapeHtml(
    song.quality || ""
  )}</span></div>
    <div class="track-duration">${song.duration && song.duration !== "-:-:-" ? escapeHtml(song.duration) : formatTime(song.duration_s)}</div>
    <div class="track-actions">
      <button class="icon-btn ${favorite ? "is-active" : ""}" data-act="like" aria-label="收藏" title="收藏">${icon(
    "heart"
  )}</button>
      <button class="icon-btn" data-act="add" aria-label="加入歌单" title="加入歌单">${icon("plus")}</button>
      <button class="icon-btn" data-act="download" aria-label="下载" title="下载">${icon("download")}</button>
      <button class="icon-btn" data-act="more" aria-label="更多" title="更多">${icon("more")}</button>
    </div>
  </div>`;
}

export function renderTrackList(container, songs, options = {}) {
  const {
    showIndex = true,
    list = songs,
    emptyHtml = "",
    emptyTitle = "这里还是空的",
    emptyText = "去搜索喜欢的音乐吧",
    extraBadge = null,
    contextName = "tracklist",
  } = options;
  if (!songs.length) {
    container.innerHTML =
      emptyHtml ||
      `<div class="empty-state">${icon("music")}<h3>${escapeHtml(emptyTitle)}</h3><p>${escapeHtml(emptyText)}</p></div>`;
    return;
  }
  const currentId = state.current?.id;
  container._musicdgList = list;
  container.innerHTML = songs
    .map((song, index) =>
      trackRowHtml(song, index, {
        showIndex,
        currentId,
        extraBadge: extraBadge ? extraBadge(song) : "",
      })
    )
    .join("");

  if (container.dataset.bound === "1") return;
  container.dataset.bound = "1";
  container.dataset.contextName = contextName;

  const getList = () => container._musicdgList || songs;

  container.addEventListener("click", async (event) => {
    const row = event.target.closest(".track");
    if (!row) return;
    const index = Number(row.dataset.index);
    const song = getList()[index];
    if (!song) return;
    const actionBtn = event.target.closest("[data-act]");
    if (actionBtn) {
      event.stopPropagation();
      const act = actionBtn.dataset.act;
      if (act === "like") {
        await toggleFavorite(song);
        actionBtn.classList.toggle("is-active", isFavorite(song.id));
      } else if (act === "add") {
        addToPlaylistFlow(song);
      } else if (act === "download") {
        downloadSong(song);
      } else if (act === "more") {
        const rect = actionBtn.getBoundingClientRect();
        showSongMenu(
          { preventDefault() {}, clientX: rect.left, clientY: rect.bottom + 4 },
          song,
          { list: getList(), index }
        );
      }
      return;
    }
    const playBtn = event.target.closest(".track-play");
    if (playBtn && song.id === state.current?.id) {
      const { togglePlay } = await import("./player.js");
      togglePlay();
      return;
    }
    await playFromList(getList(), index);
  });

  container.addEventListener("contextmenu", (event) => {
    const row = event.target.closest(".track");
    if (!row) return;
    const index = Number(row.dataset.index);
    const song = getList()[index];
    if (song) showSongMenu(event, song, { list: getList(), index });
  });

  container.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const row = event.target.closest(".track");
    if (!row) return;
    event.preventDefault();
    const index = Number(row.dataset.index);
    playFromList(getList(), index);
  });
}

export function setTrackListData(container, songs) {
  container._musicdgList = songs;
}

export function markCurrentTrack(container) {
  if (!container) return;
  const currentId = state.current?.id || null;
  container.querySelectorAll(".track").forEach((row) => {
    const active = row.dataset.id === currentId;
    row.classList.toggle("is-current", active);
    const play = row.querySelector(".track-play");
    if (play) play.innerHTML = icon(active && state.playing ? "pause" : "play");
  });
}

export function trackMetaLine(song) {
  return `${song.singers || "未知歌手"}${song.album ? " · " + song.album : ""} · ${song.file_size || formatBytes(
    song.file_size_bytes
  )}`;
}
