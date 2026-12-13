// Aurora theme — demonstrates addStyle + addSettingsSection + persistent settings.
export default function activate(MusicDG, info) {
  let strength = 0.55;
  let raf = 0;

  const removeStyle = MusicDG.ui.addStyle(`
    .aurora-layer {
      position: fixed;
      inset: -20%;
      z-index: 0;
      pointer-events: none;
      opacity: var(--aurora-strength, 0.55);
      background:
        radial-gradient(45% 35% at 20% 20%, rgba(139, 92, 246, 0.5), transparent 70%),
        radial-gradient(40% 45% at 78% 30%, rgba(34, 211, 238, 0.35), transparent 70%),
        radial-gradient(50% 45% at 55% 85%, rgba(244, 114, 182, 0.28), transparent 70%);
      filter: blur(24px) saturate(1.2);
      animation: aurora-drift 18s ease-in-out infinite alternate;
      mix-blend-mode: screen;
    }
    [data-theme="light"] .aurora-layer { mix-blend-mode: multiply; opacity: calc(var(--aurora-strength, 0.55) * 0.35); }
    @keyframes aurora-drift {
      0% { transform: translate3d(-2%, -1%, 0) rotate(-2deg) scale(1.02); }
      50% { transform: translate3d(2%, 2%, 0) rotate(2deg) scale(1.06); }
      100% { transform: translate3d(-1%, 1%, 0) rotate(-1deg) scale(1.03); }
    }
  `);

  const layer = document.createElement("div");
  layer.className = "aurora-layer";
  document.body.appendChild(layer);
  layer.style.setProperty("--aurora-strength", String(strength));

  MusicDG.ui.addSettingsSection({
    id: "aurora",
    title: "极光主题",
    description: "调整极光光晕强度",
    render(body) {
      body.innerHTML = `
        <div class="setting-row">
          <div class="setting-label"><strong>光晕强度</strong><span>拖动后立即生效，保存在 Mod 设置中</span></div>
          <input class="range" type="range" min="0" max="100" value="${Math.round(strength * 100)}" style="width:180px">
        </div>
        <div class="setting-row">
          <div class="setting-label"><strong>当前状态</strong><span>关闭 Mod 即可完全移除</span></div>
          <span class="badge badge-ok">运行中</span>
        </div>`;
      const range = body.querySelector("input[type=range]");
      range?.addEventListener("input", () => {
        strength = Number(range.value) / 100;
        layer.style.setProperty("--aurora-strength", String(strength));
        MusicDG.mod.settings.set("strength", strength).catch(() => {});
      });
    },
  });

  MusicDG.mod.settings
    .get("strength", 0.55)
    .then((value) => {
      strength = Number(value);
      layer.style.setProperty("--aurora-strength", String(strength));
    })
    .catch(() => {});

  function tick() {
    raf = requestAnimationFrame(tick);
    layer.style.filter = `blur(${22 + Math.sin(Date.now() / 4000) * 4}px) saturate(1.2)`;
  }
  tick();

  return () => {
    cancelAnimationFrame(raf);
    layer.remove();
    removeStyle();
    MusicDG.mod.log("aurora removed");
  };
}
