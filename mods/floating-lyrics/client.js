// Floating player — uses a real OS-level floating window.
//
// Chromium's Document Picture-in-Picture creates an always-on-top window that
// survives switching apps. Browsers without it fall back to a popup window.
export default function activate(MusicDG, info) {
  let windowRef = null;
  let unsubscribe = [];

  function cleanupEvents() {
    unsubscribe.forEach((fn) => fn());
    unsubscribe = [];
  }

  function renderInto(body, controller) {
    body.innerHTML = `<div class="floating-player">
      <div class="floating-player-main">
        <div class="cover" data-fp-cover></div>
        <div class="floating-player-meta">
          <div class="floating-player-title" data-fp-title>还没有播放歌曲</div>
          <div class="floating-player-artist" data-fp-artist>来自 MusicDG 悬浮窗口</div>
        </div>
        <button class="icon-btn" data-fp-close title="关闭">${MusicDG.ui.icon("x")}</button>
      </div>
      <div class="floating-player-progress"><i data-fp-progress></i></div>
      <div class="floating-player-time"><span data-fp-current>0:00</span><span data-fp-total>0:00</span></div>
      <div class="floating-player-controls">
        <button class="icon-btn" data-fp-prev>${MusicDG.ui.icon("prev")}</button>
        <button class="floating-player-play" data-fp-play>${MusicDG.ui.icon("play")}</button>
        <button class="icon-btn" data-fp-next>${MusicDG.ui.icon("next")}</button>
      </div>
    </div>`;

    const cover = body.querySelector("[data-fp-cover]");
    const title = body.querySelector("[data-fp-title]");
    const artist = body.querySelector("[data-fp-artist]");
    const progress = body.querySelector("[data-fp-progress]");
    const current = body.querySelector("[data-fp-current]");
    const total = body.querySelector("[data-fp-total]");
    const playBtn = body.querySelector("[data-fp-play]");

    body.querySelector("[data-fp-close]").addEventListener("click", () => controller.close());
    body.querySelector("[data-fp-prev]").addEventListener("click", () => MusicDG.player.prev());
    body.querySelector("[data-fp-play]").addEventListener("click", () => MusicDG.player.toggle());
    body.querySelector("[data-fp-next]").addEventListener("click", () => MusicDG.player.next());

    function renderSong(song) {
      if (!song) return;
      cover.innerHTML = song.cover ? `<img src="${MusicDG.ui.escapeHtml(song.cover)}" alt="">` : "";
      title.textContent = song.title;
      artist.textContent = `${song.singers} · ${song.source_label || ""}`;
      total.textContent = song.duration || "0:00";
    }

    function renderTime({ currentTime, duration }) {
      const length = duration || 0;
      progress.style.width = `${length ? Math.min(100, (currentTime / length) * 100) : 0}%`;
      current.textContent = MusicDG.ui.formatTime(currentTime);
      total.textContent = MusicDG.ui.formatTime(length);
    }

    unsubscribe.forEach((fn) => fn());
    unsubscribe = [
      MusicDG.events.on("player:track", renderSong),
      MusicDG.events.on("player:time", renderTime),
      MusicDG.events.on("player:state", ({ playing }) => {
        playBtn.innerHTML = MusicDG.ui.icon(playing ? "pause" : "play");
      }),
    ];
    renderSong(MusicDG.player.current);
    if (MusicDG.player.current) renderTime({ currentTime: 0, duration: MusicDG.player.current.duration_s });
  }

  async function open() {
    if (windowRef) {
      windowRef.focus();
      return;
    }
    try {
      windowRef = await MusicDG.ui.openFloatingWindow({
        title: "MusicDG 悬浮播放器",
        width: 360,
        height: 190,
        onClose: () => {
          windowRef = null;
          cleanupEvents();
        },
        render: (body, controller) => renderInto(body, controller),
      });
      if (!windowRef) return;
      if (windowRef.kind === "popup") {
        MusicDG.ui.toast("当前浏览器不支持置顶悬浮窗，已使用独立弹窗（Chrome / Edge 116+ 支持置顶）", "info", 4200);
      }
    } catch (error) {
      windowRef = null;
      MusicDG.ui.toast(`无法打开悬浮窗：${error.message || error}`, "error", 3200);
    }
  }

  MusicDG.ui.addSidebarItem({
    id: "floating",
    label: "悬浮播放器",
    icon: "lyrics",
    onClick: () => open(),
    order: 20,
  });

  MusicDG.ui.addPlayerButton({
    id: "floating-open",
    icon: "external",
    title: "系统级悬浮播放器",
    onClick: () => open(),
  });

  return () => {
    cleanupEvents();
    windowRef?.close();
    windowRef = null;
  };
}
