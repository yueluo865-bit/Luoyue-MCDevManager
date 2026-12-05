"use client";

import { useEffect, useState } from "react";
import { Moon } from "lucide-react";
import { COLOR_THEME_KEY, resolveColorTheme, type ColorTheme } from "../lib/color-theme";

export default function ThemeToggle() {
  const [theme, setTheme] = useState<ColorTheme>("light");

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const syncTheme = () => {
      let preference: string | null = null;
      try { preference = localStorage.getItem(COLOR_THEME_KEY); } catch {}
      const next = resolveColorTheme(preference, media.matches);
      document.documentElement.dataset.theme = next;
      setTheme(next);
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === COLOR_THEME_KEY || event.key === null) syncTheme();
    };
    syncTheme();
    window.addEventListener("storage", onStorage);
    media.addEventListener("change", syncTheme);
    return () => {
      window.removeEventListener("storage", onStorage);
      media.removeEventListener("change", syncTheme);
    };
  }, []);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    setTheme(next);
    try { localStorage.setItem(COLOR_THEME_KEY, next); } catch {}
  };

  return (
    <div className="sidebar-theme-control">
      <div className="theme-toggle">
        <Moon size={18} aria-hidden="true" />
        <span className="theme-toggle-label">深色模式</span>
        <button
          className="theme-toggle-switch"
          type="button"
          role="switch"
          aria-checked={theme === "dark"}
          aria-label="深色模式"
          title={theme === "dark" ? "关闭深色模式" : "开启深色模式"}
          onClick={toggleTheme}
        >
          <span className="theme-toggle-track" aria-hidden="true"><span /></span>
        </button>
      </div>
    </div>
  );
}
