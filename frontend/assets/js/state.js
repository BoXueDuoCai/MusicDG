// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
// Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

// Global application state + a tiny event bus.

const listeners = new Map();

export function on(event, handler) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(handler);
  return () => listeners.get(event)?.delete(handler);
}

export function emit(event, payload) {
  listeners.get(event)?.forEach((handler) => {
    try {
      handler(payload);
    } catch (err) {
      console.error("[MusicDG]", event, err);
    }
  });
  if (event !== "*") emit("*", { event, payload });
}

const LS_KEY = "musicdg.ui.v1";

function readLocal() {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

const local = readLocal();

export const state = {
  view: "search",
  viewParam: null,
  catalog: [],
  groups: [],
  sourceMap: new Map(),
  enabledSources: new Set(),
  defaultSources: [],
  settings: {},

  search: {
    id: null,
    query: "",
    running: false,
    results: [],
    groups: new Map(), // mergeKey -> { key, songs: [], best, sources:Set }
    statuses: new Map(),
    order: new Map(),
    doneCount: 0,
    totalSources: 0,
    startedAt: 0,
    elapsed: 0,
    finished: false,
    groupMode: local.groupMode !== false,
    sort: local.sort || "priority",
    closeStream: null,
  },

  queue: [],
  queueIndex: -1,
  current: null,
  playing: false,
  loadingAudio: false,
  mode: local.mode || "loop",
  shufflePool: [],
  volume: typeof local.volume === "number" ? local.volume : 0.82,
  muted: false,

  favorites: new Map(),
  playlists: [],
  downloads: [],
  history: [],
  recentKeywords: [],

  nowPlayingOpen: false,
  queueOpen: false,
  sourceModalOpen: false,
  lyrics: { lines: [], current: -1, loading: false, raw: "" },

  stats: {},
  networkError: "",
  mods: [],
  modsInfo: null,
};

export function setState(patch) {
  Object.assign(state, patch);
  emit("change", patch);
}

export function saveLocal(patch = {}) {
  const data = { ...readLocal(), ...patch };
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(data));
  } catch {
    /* ignore quota errors */
  }
}

export function isFavorite(songId) {
  return state.favorites.has(songId);
}

export function sourceLabel(key) {
  return state.sourceMap.get(key)?.cn || key;
}

export function sourceShort(key) {
  return (state.sourceMap.get(key)?.cn || key).replace(/(音乐|客户端)$/g, "");
}
