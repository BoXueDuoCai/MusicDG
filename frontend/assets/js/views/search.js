// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
// Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

// Search view: SSE-streamed results, source filtering status, duplicate merging.

import { api, openSearchStream } from "../api.js";
import { playFromList } from "../actions.js";
import { playSong } from "../player.js";
import { emit, saveLocal, state } from "../state.js";
import { markCurrentTrack, renderTrackList, setTrackListData } from "../tracklist.js";
import {
  escapeHtml,
  icon,
  normalize,
  openModal,
  qualityClass,
  showContextMenu,
  toast,
} from "../util.js";
import { openSourceManager, toggleSource } from "../sources.js";

const HOT_KEYWORDS = ["周杰伦", "林俊杰", "陈奕迅", "Taylor Swift", "粤语经典", "轻音乐", "ACG", "夜跑电音"];
const QUALITY_SCORE = { "hi-res": 100, sq: 90, aac: 50, ogg: 45, "320k": 60, "192k": 40, "128k": 20 };
const PREVIEW_PENALTY = 45;

let host = null;
let els = {};
let activeFilter = null;
let groupById = new Map();
let renderTimer = null;
let tickTimer = null;

export function mountSearchView(container) {
  host = container;
  container.innerHTML = `
    <section class="view view-search">
      <div class="hero" data-hero>
        <div class="hero-glow"></div>
        <div class="hero-badge">${icon("sparkles")} 聚合 ${state.catalog.length} 个音源 · 无会员 · 无广告</div>
        <h1>搜索全网<span class="grad">音乐</span></h1>
        <p class="hero-sub">一次搜索，逐条返回。点开即播，也能下载到本地。</p>
        <form class="hero-search" data-hero-form>
          ${icon("search")}
          <input class="hero-input" data-hero-input type="search" placeholder="搜索歌曲、歌手、专辑…" autocomplete="off" spellcheck="false">
          <button class="btn btn-primary" type="submit">搜索</button>
        </form>
        <div class="hero-keywords" data-keywords></div>
        <div class="hero-sources" data-source-chips></div>
      </div>
      <div class="results" data-results hidden>
        <div class="results-bar">
          <div class="results-summary" data-summary></div>
          <div class="results-tools">
            <label class="switch-field" title="合并不同音源中的同一首歌">
              <span>合并同曲</span>
              <button class="switch" data-merge role="switch" aria-checked="true"><i></i></button>
            </label>
            <select class="select select-sm" data-sort aria-label="排序方式">
              <option value="priority">来源优先级</option>
              <option value="quality">音质优先</option>
              <option value="duration">时长最短</option>
            </select>
            <button class="btn btn-ghost btn-sm" data-play-all>${icon("play")} 播放全部</button>
            <button class="btn btn-ghost btn-sm" data-stop hidden>${icon("x")} 停止等待</button>
            <button class="btn btn-ghost btn-sm" data-restart>${icon("refresh")} 重新搜索</button>
          </div>
        </div>
        <div class="status-strip" data-status></div>
        <div class="results-list" data-list></div>
        <div class="results-foot" data-foot></div>
      </div>
    </section>`;
  els = {
    hero: container.querySelector("[data-hero]"),
    form: container.querySelector("[data-hero-form]"),
    input: container.querySelector("[data-hero-input]"),
    keywords: container.querySelector("[data-keywords]"),
    sourceChips: container.querySelector("[data-source-chips]"),
    results: container.querySelector("[data-results]"),
    summary: container.querySelector("[data-summary]"),
    status: container.querySelector("[data-status]"),
    list: container.querySelector("[data-list]"),
    foot: container.querySelector("[data-foot]"),
    merge: container.querySelector("[data-merge]"),
    sort: container.querySelector("[data-sort]"),
    restart: container.querySelector("[data-restart]"),
    playAll: container.querySelector("[data-play-all]"),
    stop: container.querySelector("[data-stop]"),
  };

  els.form.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = els.input.value.trim();
    if (query) performSearch(query);
  });
  els.keywords.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-keyword]");
    if (!chip) return;
    els.input.value = chip.dataset.keyword;
    performSearch(chip.dataset.keyword);
  });
  els.sourceChips.addEventListener("click", async (event) => {
    const manage = event.target.closest("[data-manage-sources]");
    if (manage) {
      openSourceManager(() => renderSourceChips());
      return;
    }
    const chip = event.target.closest("[data-source]");
    if (!chip) return;
    await toggleSource(chip.dataset.source);
    renderSourceChips();
  });
  els.merge.addEventListener("click", () => {
    state.search.groupMode = !state.search.groupMode;
    saveLocal({ groupMode: state.search.groupMode });
    renderResults();
  });
  els.sort.value = state.search.sort;
  els.sort.addEventListener("change", () => {
    state.search.sort = els.sort.value;
    saveLocal({ sort: state.search.sort });
    renderResults();
  });
  els.restart.addEventListener("click", () => {
    if (state.search.query) performSearch(state.search.query);
  });
  els.playAll.addEventListener("click", () => {
    const songs = visibleSongs();
    if (songs.length) playFromList(songs, 0);
  });
  els.stop.addEventListener("click", async () => {
    if (!state.search.running) return;
    if (state.search.id) {
      api.cancelSearch(state.search.id).catch(() => {});
    }
    if (state.search.closeStream) {
      state.search.closeStream();
      state.search.closeStream = null;
    }
    state.search.running = false;
    state.search.finished = true;
    state.search.elapsed = (performance.now() - state.search.startedAt) / 1000;
    for (const info of state.search.statuses.values()) {
      if (info.state === "running") info.state = "cancelled";
    }
    renderAll();
    toast("已停止等待剩余音源，当前结果仍可播放", "info", 2000);
  });
  els.status.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-filter-source]");
    if (!chip) return;
    const source = chip.dataset.filterSource;
    activeFilter = activeFilter === source ? null : source;
    renderAll();
  });

  // Capture click on the "N 源" badge to open the source switcher.
  els.list.addEventListener(
    "click",
    (event) => {
      const badge = event.target.closest("[data-alt]");
      if (!badge) return;
      event.preventDefault();
      event.stopPropagation();
      const group = groupById.get(badge.dataset.alt);
      if (group) showAlternatives(badge, group);
    },
    true
  );

  renderKeywords();
  renderSourceChips();
  if (state.search.results.length || state.search.running) {
    els.hero.hidden = true;
    els.results.hidden = false;
    renderAll();
  }
  tickTimer = setInterval(() => {
    if (state.search.running) updateSummary();
  }, 1000);
}

export function unmountSearchView() {
  if (tickTimer) clearInterval(tickTimer);
  tickTimer = null;
}

export function focusSearch() {
  if (!els.input) return;
  els.input.focus();
  els.input.select?.();
}

function renderKeywords() {
  const recent = (state.recentKeywords || []).slice(0, 6);
  const chips = [...new Set([...recent, ...HOT_KEYWORDS])].slice(0, 10);
  els.keywords.innerHTML = chips
    .map(
      (kw, index) =>
        `<button class="chip ${index < recent.length ? "chip-recent" : ""}" data-keyword="${escapeHtml(kw)}">${
          index < recent.length ? icon("clock") : ""
        }${escapeHtml(kw)}</button>`
    )
    .join("");
}

export function renderSourceChips() {
  if (!els.sourceChips) return;
  const enabled = [...state.enabledSources];
  const ordered = enabled
    .map((key) => state.sourceMap.get(key))
    .filter(Boolean)
    .sort((a, b) => a.priority - b.priority || a.group.localeCompare(b.group))
    .slice(0, 9);
  const chips = ordered
    .map(
      (src) =>
        `<button class="chip chip-source" data-source="${escapeHtml(src.key)}" title="点击停用该音源">${
          src.priority < 99 ? `<b class="pdot p${src.priority}"></b>` : ""
        }${escapeHtml(src.cn)}<span class="chip-x">${icon("x")}</span></button>`
    )
    .join("");
  els.sourceChips.innerHTML = `
    <span class="hero-sources-label">${icon("sliders")} 本次搜索 ${enabled.length} 个音源</span>
    <div class="chip-row">${chips}</div>
    <button class="btn btn-ghost btn-sm" data-manage-sources>${icon("settings")} 来源筛选</button>`;
}

export async function performSearch(query) {
  query = String(query || "").trim();
  if (!query) return;
  if (state.search.closeStream) {
    try {
      state.search.closeStream();
    } catch {
      /* ignore */
    }
    state.search.closeStream = null;
  }
  if (state.search.id && state.search.running) {
    api.cancelSearch(state.search.id).catch(() => {});
  }
  state.search = {
    ...state.search,
    id: null,
    query,
    running: true,
    results: [],
    groups: new Map(),
    statuses: new Map(),
    order: new Map(),
    doneCount: 0,
    totalSources: state.enabledSources.size,
    startedAt: performance.now(),
    elapsed: 0,
    finished: false,
    closeStream: null,
  };
  activeFilter = null;
  groupById = new Map();
  if (els.hero) els.hero.hidden = true;
  if (els.results) els.results.hidden = false;
  els.list.innerHTML = skeletonHtml();
  els.foot.innerHTML = "";
  els.summary.innerHTML = `<span class="spinner"></span><strong>正在搜索「${escapeHtml(query)}」</strong><span class="muted">音源正在并发解析…</span>`;
  els.status.innerHTML = "";
  renderFooter();
  emit("search:start", { query });

  try {
    const payload = await api.search({
      query,
      sources: [...state.enabledSources],
      size: state.settings.search_size || 5,
      timeout: state.settings.source_timeout || 35,
    });
    state.search.id = payload.search_id;
    state.recentKeywords = payload.recent || state.recentKeywords;
    renderKeywords();
    const close = openSearchStream(payload.search_id, {
      onMeta(data) {
        state.search.totalSources = data.sources.length;
        state.search.statuses = new Map();
        for (const src of data.sources) {
          state.search.statuses.set(src.key, { state: "running", label: src.label, count: 0 });
          if (!state.search.order.has(src.key)) state.search.order.set(src.key, state.search.order.size);
        }
        scheduleStatus();
      },
      onSong(data) {
        const song = data.song;
        song._ensuredAt = 0;
        state.search.results.push(song);
        addToGroup(song);
        if (!state.search.order.has(song.source)) state.search.order.set(song.source, state.search.order.size);
        scheduleRender();
      },
      onSource(data) {
        state.search.statuses.set(data.source, data);
        state.search.doneCount = [...state.search.statuses.values()].filter((s) => s.state !== "running").length;
        scheduleStatus();
        scheduleRender();
      },
      onNotice(data) {
        if (data?.message) toast(data.message, "info");
      },
      onDone(data) {
        state.search.running = false;
        state.search.finished = true;
        state.search.elapsed = data.elapsed;
        state.search.doneCount = state.search.totalSources;
        state.search.closeStream = null;
        scheduleStatus();
        scheduleRender();
        emit("search:done", data);
      },
      onError() {
        state.search.running = false;
        scheduleStatus();
        toast("搜索连接中断，已保留当前结果", "error");
      },
    });
    state.search.closeStream = close;
  } catch (error) {
    state.search.running = false;
    els.summary.innerHTML = `<strong>搜索失败</strong><span class="muted">${escapeHtml(error.message || "")}</span>`;
    els.list.innerHTML = emptyState(
      "alert",
      "搜索未能开始",
      error.message || "请确认后端服务仍在运行"
    );
    toast(error.message || "搜索失败", "error");
  }
}

function addToGroup(song) {
  const key = mergeKey(song);
  let group = state.search.groups.get(key);
  if (!group) {
    group = { key, songs: [], best: song, sources: new Set() };
    state.search.groups.set(key, group);
  }
  group.songs.push(song);
  group.sources.add(song.source);
  if (scoreSong(song) > scoreSong(group.best)) group.best = song;
}

function mergeKey(song) {
  return `${normalize(song.title)}|${normalize(String(song.singers || "").split(/[,，/&、]/)[0])}`;
}

function scoreSong(song) {
  const rankScore = 1000 - (song.rank ?? 99) * 10;
  const quality = QUALITY_SCORE[String(song.quality).toLowerCase()] || 10;
  const preview = song.preview ? PREVIEW_PENALTY : 0;
  const size = Math.min(30, (song.file_size_bytes || 0) / (30 * 1024 * 1024));
  return rankScore + quality + size - preview;
}

function scheduleRender() {
  if (renderTimer) return;
  renderTimer = setTimeout(() => {
    renderTimer = null;
    renderAll();
  }, 110);
}

function scheduleStatus() {
  if (!els.status) return;
  renderStatus();
  updateSummary();
}

function renderAll() {
  if (!host || !els.list) return;
  renderResults();
  renderStatus();
  updateSummary();
  renderFooter();
}

function visibleSongs() {
  const s = state.search;
  let songs = s.results;
  if (activeFilter) songs = songs.filter((song) => song.source === activeFilter);
  if (s.groupMode && !activeFilter) {
    const groups = [...s.groups.values()].filter((g) => g.songs.length);
    const sort = s.sort;
    groups.sort((a, b) => {
      if (sort === "quality") return scoreSong(b.best) - scoreSong(a.best);
      if (sort === "duration") return (a.best.duration_s || 1e9) - (b.best.duration_s || 1e9);
      return comparePriority(a.best, b.best);
    });
    groupById = new Map(groups.map((g) => [g.best.id, g]));
    return groups.map((g) => g.best);
  }
  groupById = new Map();
  songs = [...songs];
  songs.sort((a, b) => {
    if (s.sort === "quality") return scoreSong(b) - scoreSong(a);
    if (s.sort === "duration") return (a.duration_s || 1e9) - (b.duration_s || 1e9);
    return comparePriority(a, b);
  });
  return songs;
}

function comparePriority(a, b) {
  const rankA = a.rank ?? 99;
  const rankB = b.rank ?? 99;
  if (rankA !== rankB) return rankA - rankB;
  const seqA = a.source_seq ?? 999;
  const seqB = b.source_seq ?? 999;
  if (seqA !== seqB) return seqA - seqB;
  return (a.arrival ?? 0) - (b.arrival ?? 0);
}

function renderResults() {
  const songs = visibleSongs();
  const model = state.search;
  if (!songs.length) {
    if (model.running) {
      if (!els.list.querySelector(".skeleton-row")) els.list.innerHTML = skeletonHtml();
      return;
    }
    els.list.innerHTML = emptyState(
      "search",
      "没有找到相关歌曲",
      model.results.length
        ? "当前筛选下没有结果，换个音源或取消筛选试试"
        : "换个关键词，或在「来源筛选」中启用更多音源"
    );
    return;
  }
  renderTrackList(els.list, songs, {
    list: songs,
    showIndex: true,
    extraBadge: (song) => {
      const group = groupById.get(song.id);
      if (!group || group.sources.size < 2) return "";
      return `<button class="badge badge-alt" data-alt="${escapeHtml(song.id)}" title="切换音源">${
        group.sources.size
      } 源 ${icon("chevronDown")}</button>`;
    },
  });
  setTrackListData(els.list, songs);
  markCurrentTrack(els.list);
}

function renderStatus() {
  if (!els.status) return;
  const model = state.search;
  const entries = [...model.statuses.entries()];
  if (!entries.length) {
    els.status.innerHTML = "";
    return;
  }
  entries.sort((a, b) => {
    const pa = state.sourceMap.get(a[0])?.priority ?? 99;
    const pb = state.sourceMap.get(b[0])?.priority ?? 99;
    if (pa !== pb) return pa - pb;
    return (model.order.get(a[0]) ?? 99) - (model.order.get(b[0]) ?? 99);
  });
  els.status.innerHTML = entries
    .map(([key, info]) => {
      const src = state.sourceMap.get(key);
      const label = info.label || src?.cn || key;
      const clazz = `src-status is-${info.state || "running"}${activeFilter === key ? " is-active" : ""}`;
      const detail =
        info.state === "ok"
          ? `${info.count || 0}`
          : info.state === "running"
          ? ""
          : info.state === "timeout"
          ? "超时"
          : info.state === "error"
          ? "失败"
          : info.state === "empty"
          ? "无结果"
          : "已取消";
      return `<button class="${clazz}" data-filter-source="${escapeHtml(key)}" title="${escapeHtml(
        `${label} · ${info.message || info.state || ""}`
      )}">
        <span class="src-dot"></span><span class="src-name">${escapeHtml(label)}</span>
        ${detail ? `<b class="src-count">${detail}</b>` : `<span class="src-spinner"></span>`}
      </button>`;
    })
    .join("");
}

function updateSummary() {
  if (!els.summary) return;
  const s = state.search;
  const elapsed = s.running
    ? ((performance.now() - s.startedAt) / 1000).toFixed(1)
    : Number(s.elapsed || 0).toFixed(1);
  const done = [...s.statuses.values()].filter((x) => x.state !== "running").length;
  const active = s.statuses.size || s.totalSources;
  if (s.running) {
    els.summary.innerHTML = `<span class="spinner"></span><strong>「${escapeHtml(
      s.query
    )}」</strong><span class="muted">${s.results.length} 首 · ${done}/${active} 音源已完成 · ${elapsed}s</span>`;
  } else {
    els.summary.innerHTML = `<strong>「${escapeHtml(s.query)}」</strong><span class="muted">${
      s.results.length
    } 首结果 · ${active} 个音源 · 用时 ${elapsed}s</span>`;
  }
  els.merge?.setAttribute("aria-checked", String(s.groupMode));
  els.merge?.classList.toggle("is-on", s.groupMode);
  if (els.stop) els.stop.hidden = !s.running;
}

function renderFooter() {
  if (!els.foot) return;
  const s = state.search;
  if (s.running) {
    els.foot.innerHTML = `<span class="spinner"></span> 正在等待剩余音源… 结果会实时出现`;
  } else if (s.results.length) {
    els.foot.innerHTML = `已经到底了 · 共 ${s.results.length} 首结果 · 右键歌曲可查看更多操作`;
  } else {
    els.foot.innerHTML = "";
  }
}

function showAlternatives(anchor, group) {
  const rect = anchor.getBoundingClientRect();
  const sorted = [...group.songs].sort((a, b) => comparePriority(a, b));
  const items = sorted.map((song) => ({
    label: `${song.source_label} · ${song.quality} · ${song.duration}`,
    hint: song.preview ? "试听" : "",
    icon: song.id === group.best.id ? "check" : "music",
    onClick: async () => {
      if (song.id === group.best.id) return;
      group.best = song;
      renderResults();
      await playSong(song);
    },
  }));
  showContextMenu(rect.left, rect.bottom + 4, items);
}

function skeletonHtml() {
  return Array.from({ length: 7 })
    .map(
      (_, index) => `<div class="track skeleton-row" style="--delay:${index * 40}ms">
        <div class="track-index"><span class="sk sk-dot"></span></div>
        <div class="sk sk-cover"></div>
        <div class="track-meta"><div class="sk sk-line w60"></div><div class="sk sk-line w35"></div></div>
        <div class="sk sk-line w40"></div><div class="sk sk-line w30"></div><div class="sk sk-line w40"></div>
      </div>`
    )
    .join("");
}

function emptyState(iconName, title, text) {
  return `<div class="empty-state">${icon(iconName)}<h3>${escapeHtml(title)}</h3><p>${escapeHtml(
    text || ""
  )}</p></div>`;
}

export function refreshSearchView() {
  if (!host) return;
  renderKeywords();
  renderSourceChips();
  renderAll();
}

export function searchFromAnywhere(query) {
  if (!host) {
    emit("navigate", { view: "search" });
  }
  performSearch(query);
}
