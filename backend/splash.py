# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Copyright (c) 2026 MusicDG contributors @BoXueDuoCai and DeepSeek-v4.1-flash.
# Required Notice: see NOTICE. Noncommercial use only; see LICENSE and NOTICE.

"""Lightweight animated startup splash shown while the backend imports/starts."""
from __future__ import annotations

import math
import time
from typing import Any


class LaunchSplash:
    """Tkinter startup splash.

    Tkinter is stdlib; if it is unavailable (headless Linux, no X server) the
    class simply becomes a no-op and callers fall back to console output.
    """

    def __init__(self, title: str = "MusicDG", subtitle: str = "正在启动聚合音乐服务…") -> None:
        self.ok = False
        self.root: Any = None
        self.canvas: Any = None
        self._phase = 0.0
        self._dots: list[Any] = []
        self._status_id: Any = None
        self._bar: Any = None
        self.W = 460
        self.H = 240
        try:
            import tkinter as tk

            self.tk = tk
            root = tk.Tk()
            root.withdraw()
            root.overrideredirect(True)
            root.attributes("-topmost", True)
            try:
                root.attributes("-alpha", 0.985)
            except Exception:
                pass
            screen_w, screen_h = root.winfo_screenwidth(), root.winfo_screenheight()
            x = max(0, (screen_w - self.W) // 2)
            y = max(0, (screen_h - self.H) // 3)
            root.geometry(f"{self.W}x{self.H}+{x}+{y}")
            root.configure(bg="#07080c")
            canvas = tk.Canvas(
                root,
                width=self.W,
                height=self.H,
                bg="#07080c",
                highlightthickness=1,
                highlightbackground="#2a2f42",
            )
            canvas.pack(fill="both", expand=True)

            # Diagonal gradient backdrop.
            c1, c2 = (139, 92, 246), (34, 211, 238)
            for i in range(self.H):
                t = i / max(1, self.H - 1)
                color = "#%02x%02x%02x" % (
                    int(c1[0] * (1 - t) + c2[0] * t),
                    int(c1[1] * (1 - t) + c2[1] * t),
                    int(c1[2] * (1 - t) + c2[2] * t),
                )
                canvas.create_line(0, i, self.W, i, fill=color)
            canvas.create_rectangle(18, 18, self.W - 18, self.H - 18, fill="#0b0d14", outline="#262b3c", width=1)
            canvas.create_rectangle(38, 46, 112, 120, fill="#8b5cf6", outline="")
            for i in range(14):
                t = i / 13
                canvas.create_line(
                    38,
                    46 + i * 5,
                    112,
                    46 + i * 5,
                    fill="#%02x%02x%02x"
                    % (int(139 * (1 - t) + 34 * t), int(92 * (1 - t) + 211 * t), int(246 * (1 - t) + 238 * t)),
                )
            # Music note glyph.
            canvas.create_oval(50, 92, 72, 114, fill="#0b0d14", outline="")
            canvas.create_oval(82, 82, 104, 104, fill="#0b0d14", outline="")
            canvas.create_line(70, 60, 70, 104, fill="#0b0d14", width=5)
            canvas.create_line(102, 50, 102, 94, fill="#0b0d14", width=5)
            canvas.create_line(70, 60, 102, 50, fill="#0b0d14", width=5)

            canvas.create_text(130, 56, anchor="w", text=title, fill="#eef0f7", font=("Segoe UI", 21, "bold"))
            self._status_id = canvas.create_text(
                130, 88, anchor="w", text=subtitle, fill="#9aa2b8", font=("Segoe UI", 10)
            )
            self._dots = [
                canvas.create_oval(130 + i * 14, 112, 136 + i * 14, 118, fill="#3b345a", outline="")
                for i in range(3)
            ]
            canvas.create_rectangle(38, 208, self.W - 38, 214, fill="#161b29", outline="")
            self._bar = canvas.create_rectangle(38, 208, 170, 214, fill="#8b5cf6", outline="")
            canvas.create_text(
                38,
                160,
                anchor="w",
                text="无会员 · 无广告 · 所有数据保存在本机",
                fill="#5f6880",
                font=("Segoe UI", 9),
            )
            root.deiconify()
            root.lift()
            root.update()
            self.root, self.canvas = root, canvas
            self.ok = True
        except Exception:
            self.ok = False

    def set_status(self, text: str) -> None:
        if not self.ok:
            return
        try:
            self.canvas.itemconfigure(self._status_id, text=text)
        except Exception:
            pass

    def pump(self) -> None:
        if not self.ok:
            return
        self._phase += 0.06
        try:
            # Bouncing indeterminate bar.
            span = self.W - 76 - 150
            pos = (math.sin(self._phase * 1.15) + 1) / 2
            left = 38 + pos * max(0, span)
            self.canvas.coords(self._bar, left, 208, left + 150, 214)
            for i, dot in enumerate(self._dots):
                size = 6 if int(self._phase * 2 + i) % 3 == 0 else 4
                x = 130 + i * 14
                self.canvas.coords(dot, x, 115 - size / 2, x + size, 115 + size / 2)
            self.canvas.itemconfigure(self._bar, fill=("#a78bfa", "#8b5cf6", "#22d3ee")[int(self._phase) % 3])
            self.root.update()
        except Exception:
            self.ok = False

    def close(self) -> None:
        if not self.ok:
            return
        try:
            self.root.destroy()
        except Exception:
            pass
        self.ok = False

    def __enter__(self) -> "LaunchSplash":
        return self

    def __exit__(self, *exc: Any) -> None:
        self.close()


def console_line(text: str, spinner: str = "⠋") -> None:
    """Fallback progress line for terminals without Tk."""
    try:
        print(f"\r  {spinner} {text}", end="", flush=True)
    except Exception:
        pass
