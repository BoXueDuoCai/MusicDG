// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
// Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

// Source catalog management: multi-select modal + quick toggles.

import { api } from "./api.js";
import { emit, state } from "./state.js";
import { escapeHtml, icon, openModal, toast } from "./util.js";

let saving = false;

export function enabledSources() {
  return [...state.enabledSources];
}

export async function toggleSource(key) {
  if (!key) return;
  if (state.enabledSources.has(key)) {
    if (state.enabledSources.size <= 1) {
      toast("至少保留一个音源", "info");
      return;
    }
    state.enabledSources.delete(key);
  } else {
    state.enabledSources.add(key);
  }
  emit("sources:changed");
  await persist();
  toast(
    state.enabledSources.has(key)
      ? `已启用「${state.sourceMap.get(key)?.cn || key}」`
      : `已停用「${state.sourceMap.get(key)?.cn || key}」，下次搜索生效`,
    "info",
    1600
  );
}

async function persist() {
  try {
    await api.updateSettings({ enabled_sources: [...state.enabledSources] });
  } catch (error) {
    toast(error.message || "保存音源设置失败", "error");
  }
}

export function openSourceManager(onChange) {
  const selected = new Set(state.enabledSources);
  const groups = state.groups.length
    ? state.groups
    : [
        {
          key: "all",
          label: "全部音源",
          sources: state.catalog,
        },
      ];

  const body = document.createElement("div");
  body.className = "source-manager";
  body.innerHTML = `
    <div class="source-toolbar">
      <div class="source-search">${icon("search")}<input class="input" data-source-search placeholder="搜索音源名称…"></div>
      <button class="btn btn-ghost btn-sm" data-select="all">全选</button>
      <button class="btn btn-ghost btn-sm" data-select="none">清空</button>
      <button class="btn btn-ghost btn-sm" data-select="default">恢复默认</button>
    </div>
    <div class="source-summarybar">
      <span>已启用 <b data-selected-count>${selected.size}</b> / ${state.catalog.length} 个音源</span>
      <span class="muted">第三方下载站默认不加载</span>
    </div>
    <div class="source-groups">
      ${groups
        .map(
          (group) => `
        <section class="source-group" data-group="${escapeHtml(group.key)}">
          <header>
            <h3>${escapeHtml(group.label)}</h3>
            <span class="muted" data-group-count>${group.sources.filter((s) => selected.has(s.key)).length}/${
            group.sources.length
          }</span>
          </header>
          <div class="source-grid">
            ${group.sources
              .map(
                (src) => `
              <label class="source-item ${selected.has(src.key) ? "is-on" : ""}" data-search-text="${escapeHtml(
                  `${src.cn} ${src.en} ${src.key}`
                )}">
                <input type="checkbox" data-source-key="${escapeHtml(src.key)}" ${
                  selected.has(src.key) ? "checked" : ""
                }>
                <span class="source-item-main">
                  <span class="source-item-name">${escapeHtml(src.cn)}
                    ${src.priority < 99 ? `<b class="pdot p${src.priority}"></b>` : ""}
                    ${src.auth_note ? `<span class="source-warn" title="${escapeHtml(src.auth_note)}">${icon("info")}</span>` : ""}
                  </span>
                  <span class="source-item-en">${escapeHtml(src.en)}</span>
                </span>
                <span class="checkbox-ui">${icon("check")}</span>
              </label>`
              )
              .join("")}
          </div>
        </section>`
        )
        .join("")}
    </div>`;

  const modal = openModal({
    title: "来源筛选",
    body,
    wide: true,
    actions: [
      { label: "取消" },
      {
        label: "保存并应用",
        primary: true,
        onClick: async () => {
          const chosen = [...selected];
          if (!chosen.length) {
            toast("至少选择一个音源", "error");
            return false;
          }
          state.enabledSources = new Set(chosen);
          await persist();
          emit("sources:changed");
          toast(`已启用 ${chosen.length} 个音源`, "success", 1800);
          onChange?.(chosen);
        },
      },
    ],
  });

  const panel = modal.panel;
  const searchInput = panel.querySelector("[data-source-search]");
  const countEl = panel.querySelector("[data-selected-count]");

  const sync = () => {
    countEl.textContent = String(selected.size);
    panel.querySelectorAll(".source-item").forEach((item) => {
      const input = item.querySelector("input");
      const on = selected.has(input.dataset.sourceKey);
      input.checked = on;
      item.classList.toggle("is-on", on);
    });
    panel.querySelectorAll(".source-group").forEach((group) => {
      const inputs = [...group.querySelectorAll("input")];
      const visible = inputs.filter((input) => input.closest(".source-item").style.display !== "none");
      const on = visible.filter((input) => selected.has(input.dataset.sourceKey)).length;
      const label = group.querySelector("[data-group-count]");
      if (label) label.textContent = `${on}/${visible.length}`;
    });
  };

  panel.addEventListener("change", (event) => {
    const input = event.target.closest("input[data-source-key]");
    if (!input) return;
    if (input.checked) selected.add(input.dataset.sourceKey);
    else selected.delete(input.dataset.sourceKey);
    sync();
  });

  panel.querySelectorAll("[data-select]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.select;
      if (mode === "all") state.catalog.forEach((src) => selected.add(src.key));
      else if (mode === "none") selected.clear();
      else {
        selected.clear();
        state.defaultSources.forEach((key) => selected.add(key));
      }
      sync();
    });
  });

  searchInput.addEventListener("input", () => {
    const value = searchInput.value.trim().toLowerCase();
    panel.querySelectorAll(".source-item").forEach((item) => {
      const text = (item.dataset.searchText || "").toLowerCase();
      item.style.display = !value || text.includes(value) ? "" : "none";
    });
    sync();
  });

  return modal;
}
