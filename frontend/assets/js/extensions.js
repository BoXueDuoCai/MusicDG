// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
// Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

// Extension registries filled by mods. Everything is keyed by id so a mod can
// remove/replace its own pieces without touching other mods.

import { emit } from "./state.js";

export const customViews = new Map();
export const sidebarItems = new Map();
export const settingsSections = new Map();
export const playerButtons = new Map();
export const contextMenuItems = new Map();
export const modStyles = new Map();

function changed() {
  emit("extensions:changed");
}

export function addView(def) {
  if (!def?.id) throw new Error("addView: id is required");
  customViews.set(def.id, def);
  changed();
  return def;
}

export function removeView(id) {
  if (customViews.delete(id)) changed();
}

export function addSidebarItem(def) {
  if (!def?.id) throw new Error("addSidebarItem: id is required");
  sidebarItems.set(def.id, def);
  changed();
  return def;
}

export function removeSidebarItem(id) {
  if (sidebarItems.delete(id)) changed();
}

export function addSettingsSection(def) {
  if (!def?.id) throw new Error("addSettingsSection: id is required");
  settingsSections.set(def.id, def);
  changed();
  return def;
}

export function removeSettingsSection(id) {
  if (settingsSections.delete(id)) changed();
}

export function addPlayerButton(def) {
  if (!def?.id) throw new Error("addPlayerButton: id is required");
  playerButtons.set(def.id, def);
  changed();
  return def;
}

export function removePlayerButton(id) {
  if (playerButtons.delete(id)) changed();
}

export function addContextMenuItem(def) {
  if (!def?.id) throw new Error("addContextMenuItem: id is required");
  contextMenuItems.set(def.id, def);
  changed();
  return def;
}

export function removeContextMenuItem(id) {
  if (contextMenuItems.delete(id)) changed();
}

export function addStyle(id, css) {
  if (!id || modStyles.has(id)) return;
  const style = document.createElement("style");
  style.dataset.modStyle = id;
  style.textContent = css;
  document.head.appendChild(style);
  modStyles.set(id, style);
}

export function removeStyle(id) {
  const style = modStyles.get(id);
  if (!style) return;
  style.remove();
  modStyles.delete(id);
}

export function removeModExtensions(modId) {
  for (const map of [customViews, sidebarItems, settingsSections, playerButtons, contextMenuItems]) {
    for (const [id, def] of [...map.entries()]) {
      if (def.modId === modId || String(id).startsWith(`mod:${modId}:`)) map.delete(id);
    }
  }
  for (const [id, style] of [...modStyles.entries()]) {
    if (String(id).startsWith(`mod:${modId}:`)) {
      style.remove();
      modStyles.delete(id);
    }
  }
  changed();
}

export function sortedSidebarItems() {
  return [...sidebarItems.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

export function sortedSettingsSections() {
  return [...settingsSections.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

export function sortedPlayerButtons() {
  return [...playerButtons.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}

export function listContextMenuItems() {
  return [...contextMenuItems.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}
