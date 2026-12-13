// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
// Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

// Audio playback engine: queue, repeat/shuffle, HLS preparation, media session.

import { api } from "./api.js";
import { emit, saveLocal, state } from "./state.js";
import { toast } from "./util.js";

export const audio = document.getElementById("audio");

let ensureToken = 0;
let currentObjectUrl = null;
let audioStarted = false;

audio.volume = state.volume;
audio.muted = state.muted;

function emitState(extra = {}) {
  emit("player:state", {
    playing: !audio.paused && !audio.ended,
    loading: state.loadingAudio,
    current: state.current,
    ...extra,
  });
}

function setCurrent(song) {
  state.current = song;
  state.playing = false;
  emit("player:track", song);
  updateMediaSession(song);
  emitState();
}

function updateMediaSession(song) {
  if (!("mediaSession" in navigator) || !song) return;
  try {
    const artwork = song.cover
      ? [{ src: new URL(song.cover, location.href).href, sizes: "512x512", type: "image/jpeg" }]
      : [];
    navigator.mediaSession.metadata = new MediaMetadata({
      title: song.title || "未知歌曲",
      artist: song.singers || "未知歌手",
      album: song.album || "MusicDG",
      artwork,
    });
  } catch {
    /* ignore */
  }
}

if ("mediaSession" in navigator) {
  const handlers = {
    play: () => togglePlay(true),
    pause: () => pause(),
    previoustrack: () => prev(),
    nexttrack: () => next(false),
    seekbackward: () => seek(audio.currentTime - 10),
    seekforward: () => seek(audio.currentTime + 10),
  };
  for (const [action, handler] of Object.entries(handlers)) {
    try {
      navigator.mediaSession.setActionHandler(action, handler);
    } catch {
      /* unsupported action */
    }
  }
}

audio.addEventListener("play", () => {
  state.playing = true;
  emitState();
});
audio.addEventListener("pause", () => {
  state.playing = false;
  emitState();
});
audio.addEventListener("waiting", () => {
  state.loadingAudio = true;
  emitState();
});
audio.addEventListener("canplay", () => {
  state.loadingAudio = false;
  emitState();
});
audio.addEventListener("playing", () => {
  state.loadingAudio = false;
  audioStarted = true;
  emitState();
});
audio.addEventListener("timeupdate", () => {
  emit("player:time", { currentTime: audio.currentTime, duration: audio.duration || 0 });
});
audio.addEventListener("progress", () => {
  const buffered = audio.buffered;
  const end = buffered.length ? buffered.end(buffered.length - 1) : 0;
  emit("player:buffered", { buffered: end, duration: audio.duration || 0 });
});
audio.addEventListener("durationchange", () => {
  emit("player:time", { currentTime: audio.currentTime, duration: audio.duration || 0 });
});
audio.addEventListener("ended", () => {
  emit("player:ended");
  next(true);
});
audio.addEventListener("error", async () => {
  if (!state.current || !audio.src) return;
  state.loadingAudio = false;
  emitState();
  const err = audio.error;
  if (!err) return;
  if (err.code === 1) return; // aborted by us
  const song = state.current;
  if (song._retriedAt && Date.now() - song._retriedAt < 15000) {
    toast("播放失败：音源暂时不可用，请换一个来源", "error");
    return;
  }
  song._retriedAt = Date.now();
  toast("音源可能已过期，正在自动重试…", "info");
  try {
    const resolved = await api.ensureSong(song);
    await startPlayback({ ...resolved.song, _ensuredAt: Date.now() }, { autoplay: true, keepTrack: true });
  } catch (error) {
    toast(error.message || "播放失败", "error");
  }
});

export async function startPlayback(song, { autoplay = true, keepTrack = false } = {}) {
  const token = ++ensureToken;
  state.loadingAudio = true;
  if (!keepTrack) setCurrent(song);
  else {
    state.current = song;
    updateMediaSession(song);
  }
  emitState({ loading: true });

  let playable = song;
  try {
    if (!song._ensuredAt || Date.now() - song._ensuredAt > 4 * 60 * 1000) {
      const result = await api.ensureSong(song);
      if (token !== ensureToken) return;
      playable = { ...result.song, _ensuredAt: Date.now() };
      state.current = playable;
      emit("player:track", playable);
    }
  } catch (error) {
    state.loadingAudio = false;
    emitState();
    emit("player:error", error);
    toast(error.message || "无法解析音源", "error");
    return;
  }

  if ((playable.protocol || "HTTP").toUpperCase() === "HLS") {
    const ready = await prepareHls(playable, token);
    if (!ready) return;
  }
  if (token !== ensureToken) return;

  if (currentObjectUrl) {
    try {
      URL.revokeObjectURL(currentObjectUrl);
    } catch {
      /* ignore */
    }
    currentObjectUrl = null;
  }
  audio.src = `/api/audio/${encodeURIComponent(playable.id)}?t=${Date.now()}`;
  audio.load();
  if (autoplay) {
    try {
      await audio.play();
      state.playing = true;
    } catch (error) {
      if (error.name !== "AbortError") {
        emit("player:error", error);
        toast("浏览器阻止了自动播放，请点击播放按钮", "info");
      }
    }
  }
  state.loadingAudio = false;
  emitState();
  recordHistory(playable);
}

async function prepareHls(song, token) {
  let status = null;
  try {
    status = await api.hlsStatus(song.id);
  } catch {
    status = { status: "preparing", progress: 0 };
  }
  if (status.status === "ready") return true;
  if (status.status === "error") {
    state.loadingAudio = false;
    emitState();
    toast(status.error || "HLS 音频准备失败", "error");
    return false;
  }
  toast("正在准备 HLS 音频，请稍候…", "info");
  const started = Date.now();
  while (Date.now() - started < 600000) {
    if (token !== ensureToken) return false;
    emit("player:hls", { progress: status.progress || 0 });
    await new Promise((resolve) => setTimeout(resolve, 900));
    try {
      status = await api.hlsStatus(song.id);
    } catch {
      continue;
    }
    if (status.status === "ready") return true;
    if (status.status === "error") {
      state.loadingAudio = false;
      emitState();
      toast(status.error || "HLS 音频准备失败", "error");
      return false;
    }
  }
  toast("HLS 音频准备超时", "error");
  return false;
}

function recordHistory(song) {
  api.addHistory(song).catch(() => {});
  state.history = [song, ...state.history.filter((item) => item.id !== song.id)].slice(0, 200);
  emit("history:changed");
}

export function setQueue(list, index = 0) {
  state.queue = [...list];
  state.queueIndex = index;
  if (state.mode === "shuffle") buildShuffleOrder();
  emit("queue:changed");
}

function buildShuffleOrder() {
  const indices = state.queue.map((_, idx) => idx).filter((idx) => idx !== state.queueIndex);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  state.shufflePool = indices;
}

export async function playQueueIndex(index, { autoplay = true } = {}) {
  const song = state.queue[index];
  if (!song) return;
  state.queueIndex = index;
  emit("queue:changed");
  await startPlayback(song, { autoplay });
}

export async function playSong(song, { list = null, index = 0 } = {}) {
  if (list) setQueue(list, index);
  else if (!state.queue.some((item) => item.id === song.id)) {
    setQueue([song], 0);
    state.queueIndex = 0;
  } else {
    state.queueIndex = state.queue.findIndex((item) => item.id === song.id);
  }
  await startPlayback(song);
}

export function togglePlay(force = null) {
  if (!state.current) {
    if (state.queue.length) playQueueIndex(Math.max(0, state.queueIndex));
    return;
  }
  const shouldPlay = force === null ? audio.paused : force;
  if (shouldPlay) {
    if (!audio.src) {
      startPlayback(state.current);
      return;
    }
    audio.play().catch((err) => {
      if (err.name !== "AbortError") toast("播放失败：" + err.message, "error");
    });
  } else {
    audio.pause();
  }
}

export function pause() {
  audio.pause();
}

export function next(auto = false) {
  if (!state.queue.length) return;
  if (state.mode === "one" && auto) {
    audio.currentTime = 0;
    audio.play().catch(() => {});
    return;
  }
  let index = state.queueIndex;
  if (state.mode === "shuffle") {
    if (!state.shufflePool.length) buildShuffleOrder();
    if (!state.shufflePool.length) return;
    index = state.shufflePool.shift();
    if (auto && index === state.queueIndex) {
      buildShuffleOrder();
      index = state.shufflePool.shift() ?? index;
    }
  } else {
    index += 1;
    if (index >= state.queue.length) {
      if (state.mode === "loop") index = 0;
      else {
        audio.pause();
        return;
      }
    }
  }
  playQueueIndex(index);
}

export function prev() {
  if (!state.queue.length) return;
  if (audio.currentTime > 4) {
    seek(0);
    return;
  }
  let index = state.queueIndex - 1;
  if (index < 0) index = state.mode === "loop" ? state.queue.length - 1 : 0;
  playQueueIndex(index);
}

export function seek(seconds) {
  if (!Number.isFinite(seconds)) return;
  const duration = audio.duration || 0;
  const target = duration ? Math.min(Math.max(0, seconds), duration - 0.25) : Math.max(0, seconds);
  try {
    audio.currentTime = target;
    emit("player:time", { currentTime: audio.currentTime, duration });
  } catch {
    /* ignore */
  }
}

export function seekBy(delta) {
  seek(audio.currentTime + delta);
}

export function setVolume(value, { persist = true } = {}) {
  const v = Math.min(1, Math.max(0, Number(value) || 0));
  state.volume = v;
  state.muted = v === 0;
  audio.volume = v;
  audio.muted = state.muted;
  if (persist) saveLocal({ volume: v });
  emit("player:volume", { volume: v, muted: state.muted });
}

export function toggleMute() {
  state.muted = !state.muted;
  audio.muted = state.muted;
  emit("player:volume", { volume: state.volume, muted: state.muted });
}

export function cycleMode() {
  const modes = ["loop", "one", "shuffle"];
  const idx = modes.indexOf(state.mode);
  state.mode = modes[(idx + 1) % modes.length];
  if (state.mode === "shuffle") buildShuffleOrder();
  saveLocal({ mode: state.mode });
  emit("player:mode", state.mode);
  const label = { loop: "列表循环", one: "单曲循环", shuffle: "随机播放" }[state.mode];
  toast(`播放模式：${label}`, "info", 1500);
}

export function enqueue(song, { next: isNext = false } = {}) {
  if (!song) return;
  const exists = state.queue.findIndex((item) => item.id === song.id);
  if (exists >= 0) {
    state.queue.splice(exists, 1);
    if (exists < state.queueIndex) state.queueIndex -= 1;
  }
  if (isNext && state.queue.length) {
    state.queue.splice(state.queueIndex + 1, 0, song);
  } else {
    state.queue.push(song);
  }
  emit("queue:changed");
  toast(isNext ? "已设为下一首播放" : "已加入播放队列", "success", 1600);
}

export function enqueueMany(songs, { next: isNext = false } = {}) {
  if (!songs?.length) return;
  if (isNext) {
    state.queue.splice(state.queueIndex + 1, 0, ...songs);
  } else {
    state.queue.push(...songs);
  }
  emit("queue:changed");
  toast(`已加入 ${songs.length} 首歌曲`, "success", 1600);
}

export function removeFromQueue(index) {
  if (index < 0 || index >= state.queue.length) return;
  state.queue.splice(index, 1);
  if (index < state.queueIndex) state.queueIndex -= 1;
  if (index === state.queueIndex) {
    if (state.queue.length === 0) {
      state.current = null;
      audio.pause();
      audio.removeAttribute("src");
      state.queueIndex = -1;
    } else {
      state.queueIndex = Math.min(index, state.queue.length - 1);
      playQueueIndex(state.queueIndex);
    }
  }
  emit("queue:changed");
}

export function clearQueue({ keepCurrent = true } = {}) {
  if (keepCurrent && state.current) {
    state.queue = [state.current];
    state.queueIndex = 0;
  } else {
    state.queue = [];
    state.queueIndex = -1;
    audio.pause();
    state.current = null;
    audio.removeAttribute("src");
  }
  emit("queue:changed");
}

export function getPlaybackSnapshot() {
  return {
    currentTime: audio.currentTime || 0,
    duration: audio.duration || 0,
    paused: audio.paused,
    volume: audio.volume,
    muted: audio.muted,
  };
}

export function isAudioStarted() {
  return audioStarted;
}
