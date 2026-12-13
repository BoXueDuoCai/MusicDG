// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
// Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

// Thin API client for the MusicDG backend.

class ApiError extends Error {
  constructor(message, { code = "error", status = 0, payload = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.payload = payload;
  }
}

async function request(path, { method = "GET", body = null, signal = null } = {}) {
  const options = { method, headers: {}, signal, cache: "no-store" };
  if (body !== null) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(path, options);
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new ApiError("无法连接本地服务，请确认程序仍在运行", { code: "network", status: 0 });
  }
  if (response.status === 204) return null;
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const message = (payload && (payload.detail || payload.message)) || `请求失败 (${response.status})`;
    throw new ApiError(message, { code: payload?.code || "http_error", status: response.status, payload });
  }
  return payload;
}

export const api = {
  health: () => request("/api/health"),
  sources: () => request("/api/sources"),
  settings: () => request("/api/settings"),
  updateSettings: (patch) => request("/api/settings", { method: "PUT", body: patch }),
  stats: () => request("/api/stats"),

  search: (payload) => request("/api/search", { method: "POST", body: payload }),
  cancelSearch: (id) => request(`/api/search/${id}/cancel`, { method: "POST" }),
  searchSnapshot: (id) => request(`/api/search/${id}/snapshot`),

  song: (id) => request(`/api/song/${id}`),
  ensureSong: (song) => request("/api/songs/ensure", { method: "POST", body: { song } }),

  favorites: () => request("/api/favorites"),
  addFavorite: (song) => request("/api/favorites", { method: "POST", body: { song } }),
  removeFavorite: (id) => request(`/api/favorites/${id}`, { method: "DELETE" }),

  playlists: () => request("/api/playlists"),
  createPlaylist: (name) => request("/api/playlists", { method: "POST", body: { name } }),
  renamePlaylist: (id, name) => request(`/api/playlists/${id}`, { method: "PATCH", body: { name } }),
  deletePlaylist: (id) => request(`/api/playlists/${id}`, { method: "DELETE" }),
  playlist: (id) => request(`/api/playlists/${id}`),
  addToPlaylist: (id, song) => request(`/api/playlists/${id}/items`, { method: "POST", body: { song } }),
  removeFromPlaylist: (id, songId) => request(`/api/playlists/${id}/items/${songId}`, { method: "DELETE" }),

  history: (limit = 200) => request(`/api/history?limit=${limit}`),
  addHistory: (song) => request("/api/history", { method: "POST", body: { song } }),
  clearHistory: () => request("/api/history", { method: "DELETE" }),

  downloads: () => request("/api/downloads"),
  scanDownloads: () => request("/api/downloads/scan", { method: "POST" }),
  createDownload: (song) => request("/api/downloads", { method: "POST", body: { song } }),
  cancelDownload: (id) => request(`/api/downloads/${id}/cancel`, { method: "POST" }),
  retryDownload: (id) => request(`/api/downloads/${id}/retry`, { method: "POST" }),
  removeDownload: (id) => request(`/api/downloads/${id}`, { method: "DELETE" }),
  revealDownload: (id) => request(`/api/downloads/${id}/reveal`, { method: "POST" }),
  openDownloadDir: () => request("/api/open-download-dir", { method: "POST" }),
  hlsStatus: (id) => request(`/api/hls/${id}/status`),
  lyric: async (id) => {
    const response = await fetch(`/api/lyric/${id}`, { cache: "no-store" });
    if (response.status === 204 || !response.ok) return "";
    return response.text();
  },

  mods: () => request("/api/mods"),
  scanMods: () => request("/api/mods/scan", { method: "POST" }),
  reloadAllMods: () => request("/api/mods/reload-all", { method: "POST" }),
  setModEnabled: (id, enabled, confirm = false) =>
    request(`/api/mods/${encodeURIComponent(id)}/enable`, { method: "POST", body: { enabled, confirm } }),
  modReview: (id) => request(`/api/mods/${encodeURIComponent(id)}/review`),
  reloadMod: (id) => request(`/api/mods/${encodeURIComponent(id)}/reload`, { method: "POST" }),
  modSettings: (id) => request(`/api/mods/${encodeURIComponent(id)}/settings`),
  updateModSettings: (id, patch) => request(`/api/mods/${encodeURIComponent(id)}/settings`, { method: "PUT", body: patch }),
  publishModEvent: (id, type, data) => request(`/api/mods/${encodeURIComponent(id)}/publish`, { method: "POST", body: { type, data } }),
  openModsDir: () => request("/api/mods/open-dir", { method: "POST" }),
};

/**
 * Subscribe to the SSE stream for a search.
 * handlers: {onMeta, onSource, onSong, onNotice, onDone, onError}
 * Returns a close() function.
 */
export function openSearchStream(searchId, handlers = {}) {
  const source = new EventSource(`/api/search/${searchId}/events?after=0`);
  let finished = false;
  const close = () => {
    finished = true;
    source.close();
  };
  source.addEventListener("meta", (event) => handlers.onMeta?.(JSON.parse(event.data)));
  source.addEventListener("source", (event) => handlers.onSource?.(JSON.parse(event.data)));
  source.addEventListener("song", (event) => handlers.onSong?.(JSON.parse(event.data)));
  source.addEventListener("notice", (event) => handlers.onNotice?.(JSON.parse(event.data)));
  source.addEventListener("done", (event) => {
    const data = JSON.parse(event.data);
    finished = true;
    source.close();
    handlers.onDone?.(data);
  });
  source.onerror = () => {
    if (finished) return;
    // EventSource retries on its own; only surface hard failures.
    if (source.readyState === EventSource.CLOSED) handlers.onError?.(new Error("搜索连接中断"));
  };
  return close;
}

export { ApiError };
