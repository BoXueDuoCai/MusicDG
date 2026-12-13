// Listen stats frontend — demonstrates addView + addSidebarItem + backend API.
export default function activate(MusicDG, info) {
  let unsubscribe = null;

  async function load(container) {
    container.innerHTML = `<div class="loading-block"><span class="spinner"></span> 正在读取统计…</div>`;
    try {
      const response = await fetch("/api/mods/listen-stats/summary", { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      render(container, await response.json());
    } catch (error) {
      container.innerHTML = `<div class="empty-state">${MusicDG.ui.icon("alert")}<h3>读取失败</h3><p>${MusicDG.ui.escapeHtml(
        error.message
      )}</p></div>`;
    }
  }

  function render(container, data) {
    const top = (data.top || [])
      .map(
        (item, index) => `<article class="stats-row">
          <span class="stats-index">${index + 1}</span>
          <div class="stats-meta"><strong>${MusicDG.ui.escapeHtml(item.title)}</strong><span>${MusicDG.ui.escapeHtml(
          item.singers || ""
        )} · ${MusicDG.ui.escapeHtml(item.source || "")}</span></div>
          <span class="stats-count">${item.count} 次</span>
        </article>`
      )
      .join("");
    container.innerHTML = `<div class="stats-head">
        <div class="stats-metric"><b>${data.total ?? 0}</b><span>总播放</span></div>
        <div class="stats-metric"><b>${data.unique ?? 0}</b><span>不同歌曲</span></div>
        <div class="stats-metric"><b>${data.favorites ?? 0}</b><span>收藏</span></div>
        <button class="btn btn-ghost btn-sm" data-stats-refresh>刷新</button>
        <button class="btn btn-danger-ghost btn-sm" data-stats-reset>清空</button>
      </div>
      <div class="stats-list">${top || `<div class="empty-inline">${MusicDG.ui.icon("music")}<p>还没有播放记录</p></div>`}</div>
      <p class="about-note">数据保存在 <code>data/mod_data/listen-stats/</code>，由 Mod 自己的后端接口提供。</p>`;
    container.querySelector("[data-stats-refresh]")?.addEventListener("click", () => load(container));
    container.querySelector("[data-stats-reset]")?.addEventListener("click", async () => {
      await fetch("/api/mods/listen-stats/reset", { method: "POST" });
      load(container);
    });
  }

  const viewId = MusicDG.ui.addView({
    id: "stats",
    title: "听歌统计",
    mount(container) {
      load(container);
      unsubscribe?.();
      unsubscribe = MusicDG.mod.on("updated", (data) => render(container, data));
    },
    unmount() {
      unsubscribe?.();
      unsubscribe = null;
    },
  });

  MusicDG.ui.addSidebarItem({
    id: "stats-nav",
    label: "听歌统计",
    icon: "sparkles",
    view: viewId,
    order: 10,
  });

  MusicDG.ui.addSettingsSection({
    id: "stats",
    title: "听歌统计",
    description: "由 listen-stats Mod 提供",
    render(body, context) {
      const view = MusicDG.ui.escapeHtml(viewId);
      body.innerHTML = `<div class="setting-row">
        <div class="setting-label"><strong>统计页面</strong><span>侧栏「听歌统计」或下方按钮</span></div>
        <button class="btn btn-ghost" data-open-stats>${MusicDG.ui.icon("external")} 打开</button>
      </div>`;
      body.querySelector("[data-open-stats]")?.addEventListener("click", () => {
        MusicDG.router.navigate({ view });
      });
    },
  });

  return () => {
    unsubscribe?.();
    unsubscribe = null;
  };
}
