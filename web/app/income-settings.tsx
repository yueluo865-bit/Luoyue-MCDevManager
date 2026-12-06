"use client";

import { useEffect, useRef, useState } from "react";
import {
  Check,
  Code2,
  Coins,
  ExternalLink,
  HardDrive,
  Heart,
  Info,
  Layers,
  Loader2,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import {
  DEFAULT_FESTIVAL_DECOR,
  FESTIVAL_CHANGE_EVENT,
  FESTIVAL_DECOR_KEY,
  FESTIVAL_THEMES,
  getFestivalThemeMeta,
  LEGACY_CHRISTMAS_DECOR_KEY,
  readFestivalDecor,
  saveFestivalDecor,
  summonFestivalFlyby,
  type FestivalDecorSettings,
  type FestivalDensity,
} from "../lib/festival-decor";
import {
  DEFAULT_INCLUDE_LOBBY_STATS,
  DEFAULT_INCOME_DISPLAY_RATIO,
  INCLUDE_LOBBY_STATS_KEY,
  INCOME_DISPLAY_RATIO_KEY,
  parseIncludeLobbyStats,
  parseIncomeDisplayRatio,
  readIncludeLobbyStats,
  readIncomeDisplayRatio,
} from "../lib/income-display";
import { COLOR_THEME_KEY, resolveColorTheme, type ColorTheme } from "../lib/color-theme";
import {
  APPLE_PALETTE_KEY,
  APPLE_PALETTE_OPTIONS,
  applyUiAppearance,
  DEFAULT_APPLE_PALETTE,
  DEFAULT_UI_STYLE,
  readUiAppearance,
  UI_STYLE_KEY,
  UI_STYLE_OPTIONS,
  type ApplePaletteId,
  type UiStyleId,
} from "../lib/ui-style";

type ThemeModePreference = "light" | "dark" | "system";
type SettingsMenuTab = "basic" | "appearance" | "festival" | "about";

const SETTINGS_MENU_ITEMS: Array<{
  id: SettingsMenuTab;
  label: string;
  desc: string;
  subtitle: string;
}> = [
  {
    id: "basic",
    label: "基本功能",
    desc: "统计范围与折算比例",
    subtitle: "配置联大商品统计范围与钻石人民币显示比例",
  },
  {
    id: "appearance",
    label: "界面外观",
    desc: "深浅模式与 7 套风格",
    subtitle: "切换深浅外观、设计语言体系与苹果主题色调",
  },
  {
    id: "festival",
    label: "节日彩蛋",
    desc: "四季场景与交互装饰",
    subtitle: "圣诞、万圣、春节、中秋实时场景装饰与氛围设置",
  },
  {
    id: "about",
    label: "杂项信息",
    desc: "作者、来源与开源致谢",
    subtitle: "项目作者、公开接口与内置开源工具来源说明",
  },
];

const ABOUT_SOURCES: Array<{
  name: string;
  tag: string;
  desc: string;
  href?: string;
}> = [
  {
    name: "网易我的世界开发者平台",
    tag: "官方接口",
    desc: "登录校验、收益与日分析、作品发布管理、联大商品、作品活动、评论反馈、站内邮件与结算查询。",
    href: "https://mcdev.webapp.163.com/",
  },
  {
    name: "MCDevManagerMP · BitterLemonn",
    tag: "社区参考",
    desc: "收益统计口径与开发者管理面板核心思路来源（BitterLemonn / MCDevManagerMP）。",
    href: "https://github.com/BitterLemonn",
  },
  {
    name: "Chunker",
    tag: "MIT 开源",
    desc: "HiveGamesOSS 出品的 Minecraft Java / 基岩版存档双向转换与区块预览引擎。",
    href: "https://github.com/HiveGamesOSS/Chunker",
  },
  {
    name: "7-Zip (7zz / 7za)",
    tag: "LGPL / BSD",
    desc: "本地「自测打包」高速归档与压缩包字节校验核心。",
    href: "https://www.7-zip.org/",
  },
  {
    name: "Cube 3D Text · EaseCation",
    tag: "开源项目",
    desc: "由 EaseCation 开源的方块立体字引擎（EaseCation/cube-3d-text），结合 Three.js、opentype.js 与 ClipperLib 提供本地 3D 标题建模与导出。",
    href: "https://github.com/EaseCation/cube-3d-text",
  },
  {
    name: "FFmpeg (静态媒体引擎)",
    tag: "LGPL / GPL",
    desc: "本地「素材调整」视频转码、编码压缩、时间裁剪与图片格式转换核心引擎。",
    href: "https://ffmpeg.org/",
  },
  {
    name: "四季节日彩蛋 & 天气",
    tag: "原创扩展",
    desc: "节日装饰致敬 SnowTale 桌面雪景风格并以原创 Canvas 2D + Web Audio 实现四季主题；顶部天气接入公开气象接口（Open-Meteo）。",
  },
];

const ABOUT_OSS_STACK: Array<{ name: string; license: string; role: string }> = [
  { name: "React 19", license: "MIT", role: "界面框架" },
  { name: "Next.js / vinext", license: "MIT", role: "应用与代理路由" },
  { name: "Vite 8", license: "MIT", role: "前端构建引擎" },
  { name: "TypeScript", license: "Apache-2.0", role: "类型系统" },
  { name: "Three.js", license: "MIT", role: "3D 立体字渲染" },
  { name: "opentype.js", license: "MIT", role: "字体矢量化" },
  { name: "clipper-lib", license: "BSL-1.0", role: "2D 描边偏移" },
  { name: "jsPDF", license: "MIT", role: "收益 PDF 导出" },
  { name: "Lucide Icons", license: "ISC", role: "矢量界面图标" },
];

const EXISTING_SESSION_KEYS = ["luoyue_mcdev_session_v2", "luoyue_mcdev_has_session_v1"] as const;

export function resolveClientIncludeLobbyStats(storage: Storage): boolean {
  try {
    const parsed = parseIncludeLobbyStats(storage.getItem(INCLUDE_LOBBY_STATS_KEY));
    if (parsed !== null) return parsed;
    const hasExistingSession = EXISTING_SESSION_KEYS.some((key) => Boolean(storage.getItem(key)));
    if (hasExistingSession) {
      storage.setItem(INCLUDE_LOBBY_STATS_KEY, "1");
      return true;
    }
    return DEFAULT_INCLUDE_LOBBY_STATS;
  } catch {
    return DEFAULT_INCLUDE_LOBBY_STATS;
  }
}

export function useIncomeDisplayRatio() {
  const [ratio, setRatio] = useState(DEFAULT_INCOME_DISPLAY_RATIO);
  useEffect(() => {
    const syncRatio = () => {
      try {
        setRatio(readIncomeDisplayRatio(window.localStorage));
      } catch {
        setRatio(DEFAULT_INCOME_DISPLAY_RATIO);
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === INCOME_DISPLAY_RATIO_KEY || event.key === null) syncRatio();
    };
    syncRatio();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  return [ratio, setRatio] as const;
}

export function useFestivalDecor() {
  const [decor, setDecor] = useState<FestivalDecorSettings>(DEFAULT_FESTIVAL_DECOR);

  useEffect(() => {
    const sync = () => setDecor(readFestivalDecor(window.localStorage));
    const onCustom = (event: Event) => {
      const detail = (event as CustomEvent<FestivalDecorSettings>).detail;
      if (detail && typeof detail === "object") {
        setDecor(detail);
      } else {
        sync();
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === FESTIVAL_DECOR_KEY ||
        event.key === LEGACY_CHRISTMAS_DECOR_KEY ||
        event.key === null
      ) {
        sync();
      }
    };
    sync();
    window.addEventListener(FESTIVAL_CHANGE_EVENT, onCustom);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(FESTIVAL_CHANGE_EVENT, onCustom);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return decor;
}

export function useIncludeLobbyStats() {
  const [includeLobby, setIncludeLobby] = useState(DEFAULT_INCLUDE_LOBBY_STATS);
  useEffect(() => {
    const syncPref = () => {
      try {
        setIncludeLobby(resolveClientIncludeLobbyStats(window.localStorage));
      } catch {
        setIncludeLobby(readIncludeLobbyStats({ getItem: () => null }));
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === INCLUDE_LOBBY_STATS_KEY || event.key === null) syncPref();
    };
    syncPref();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  return [includeLobby, setIncludeLobby] as const;
}

function readThemePreference(): ThemeModePreference {
  try {
    const raw = window.localStorage.getItem(COLOR_THEME_KEY);
    if (raw === "light" || raw === "dark") return raw;
  } catch {}
  return "system";
}

function applyThemePreference(pref: ThemeModePreference): ColorTheme {
  const systemDark =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  const resolved = resolveColorTheme(pref === "system" ? null : pref, systemDark);
  document.documentElement.dataset.theme = resolved;
  return resolved;
}

export default function IncomeSettings({
  ratio,
  includeLobby,
  onSave,
}: {
  ratio: number;
  includeLobby: boolean;
  onSave: (next: { ratio: number; includeLobby: boolean }) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const savedAppearanceRef = useRef<{
    style: UiStyleId;
    applePalette: ApplePaletteId;
    themeMode: ThemeModePreference;
    festival: FestivalDecorSettings;
  }>({
    style: DEFAULT_UI_STYLE,
    applePalette: DEFAULT_APPLE_PALETTE,
    themeMode: "system",
    festival: DEFAULT_FESTIVAL_DECOR,
  });
  const committedRef = useRef(false);
  const [draft, setDraft] = useState(String(ratio));
  const [draftIncludeLobby, setDraftIncludeLobby] = useState(includeLobby);
  const [savedStyle, setSavedStyle] = useState<UiStyleId>(DEFAULT_UI_STYLE);
  const [savedPalette, setSavedPalette] = useState<ApplePaletteId>(DEFAULT_APPLE_PALETTE);
  const [savedThemeMode, setSavedThemeMode] = useState<ThemeModePreference>("system");
  const [savedFestival, setSavedFestival] = useState<FestivalDecorSettings>(DEFAULT_FESTIVAL_DECOR);
  const [resolvedTheme, setResolvedTheme] = useState<ColorTheme>("light");
  const [draftStyle, setDraftStyle] = useState<UiStyleId>(DEFAULT_UI_STYLE);
  const [draftPalette, setDraftPalette] = useState<ApplePaletteId>(DEFAULT_APPLE_PALETTE);
  const [draftThemeMode, setDraftThemeMode] = useState<ThemeModePreference>("system");
  const [draftFestival, setDraftFestival] = useState<FestivalDecorSettings>(DEFAULT_FESTIVAL_DECOR);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<SettingsMenuTab>("basic");
  const [cacheItems, setCacheItems] = useState<
    Array<{
      id: string;
      label: string;
      desc: string;
      pathHint: string;
      bytes: number;
      fileCount: number;
      exists: boolean;
    }>
  >([]);
  const [cacheTotalBytes, setCacheTotalBytes] = useState(0);
  const [cacheLoading, setCacheLoading] = useState(false);
  const [cacheClearing, setCacheClearing] = useState(false);
  const [cacheMessage, setCacheMessage] = useState("");
  const [cacheError, setCacheError] = useState("");

  function formatCacheSize(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    if (bytes < 1024) return `${Math.round(bytes)} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  async function scanLocalCache(silent = false) {
    if (!silent) setCacheLoading(true);
    setCacheError("");
    try {
      const response = await fetch("/api/system/cache", { cache: "no-store" });
      const payload = (await response.json()) as {
        ok?: boolean;
        totalBytes?: number;
        items?: typeof cacheItems;
        error?: string;
      };
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error || "扫描本机缓存失败");
      }
      setCacheTotalBytes(payload.totalBytes ?? 0);
      setCacheItems(payload.items ?? []);
    } catch (err) {
      setCacheError(err instanceof Error ? err.message : "扫描本机缓存失败");
    } finally {
      setCacheLoading(false);
    }
  }

  async function handleClearCache(targets?: string[]) {
    setCacheClearing(true);
    setCacheError("");
    setCacheMessage("");
    try {
      const response = await fetch("/api/system/cache", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(targets ? { targets } : {}),
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        freedBytes?: number;
        totalBytes?: number;
        items?: typeof cacheItems;
        error?: string;
      };
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error || "清除缓存失败");
      }
      setCacheTotalBytes(payload.totalBytes ?? 0);
      setCacheItems(payload.items ?? []);
      const freed = payload.freedBytes ?? 0;
      setCacheMessage(
        freed > 0
          ? `已释放 ${formatCacheSize(freed)} 空间（作品、启动器与依赖已安全保留）。`
          : "当前已非常干净，没有多余缓存可清理。",
      );
    } catch (err) {
      setCacheError(err instanceof Error ? err.message : "清除缓存失败");
    } finally {
      setCacheClearing(false);
    }
  }

  useEffect(() => {
    if (open && activeTab === "basic") {
      void scanLocalCache(cacheItems.length > 0);
    }
  }, [open, activeTab]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const syncAppearance = () => {
      const current = readUiAppearance(window.localStorage);
      const themeMode = readThemePreference();
      const festival = readFestivalDecor(window.localStorage);
      savedAppearanceRef.current = {
        style: current.style,
        applePalette: current.applePalette,
        themeMode,
        festival,
      };
      setSavedStyle(current.style);
      setSavedPalette(current.applePalette);
      setSavedThemeMode(themeMode);
      setSavedFestival(festival);
      setDraftStyle(current.style);
      setDraftPalette(current.applePalette);
      setDraftThemeMode(themeMode);
      setDraftFestival(festival);
      applyUiAppearance(current.style, current.applePalette);
      setResolvedTheme(applyThemePreference(themeMode));
    };
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === UI_STYLE_KEY ||
        event.key === APPLE_PALETTE_KEY ||
        event.key === COLOR_THEME_KEY ||
        event.key === FESTIVAL_DECOR_KEY ||
        event.key === LEGACY_CHRISTMAS_DECOR_KEY ||
        event.key === null
      ) {
        syncAppearance();
      }
    };
    const onMediaChange = () => {
      // Only update resolved theme when following system; never blow away unsaved modal draft!
      const isModalOpen = Boolean(dialog.current?.open);
      if (isModalOpen) return;
      const themeMode = readThemePreference();
      if (themeMode === "system") {
        setResolvedTheme(applyThemePreference("system"));
      }
    };
    syncAppearance();
    window.addEventListener("storage", onStorage);
    media.addEventListener("change", onMediaChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      media.removeEventListener("change", onMediaChange);
    };
  }, []);

  function previewStyle(nextStyle: UiStyleId) {
    setDraftStyle(nextStyle);
    applyUiAppearance(nextStyle, draftPalette);
  }

  function previewPalette(nextPalette: ApplePaletteId) {
    setDraftPalette(nextPalette);
    applyUiAppearance("apple", nextPalette);
  }

  function previewThemeMode(nextMode: ThemeModePreference) {
    setDraftThemeMode(nextMode);
    setResolvedTheme(applyThemePreference(nextMode));
  }

  function previewFestival(patch: Partial<FestivalDecorSettings>) {
    setDraftFestival((prev) => {
      const next = { ...prev, ...patch };
      window.dispatchEvent(new CustomEvent(FESTIVAL_CHANGE_EVENT, { detail: next }));
      return next;
    });
  }

  function handleDialogClose() {
    if (!committedRef.current) {
      const saved = savedAppearanceRef.current;
      applyUiAppearance(saved.style, saved.applePalette);
      setResolvedTheme(applyThemePreference(saved.themeMode));
      window.dispatchEvent(new CustomEvent(FESTIVAL_CHANGE_EVENT, { detail: saved.festival }));
      setDraftStyle(saved.style);
      setDraftPalette(saved.applePalette);
      setDraftThemeMode(saved.themeMode);
      setDraftFestival(saved.festival);
      setDraftIncludeLobby(includeLobby);
    }
    committedRef.current = false;
    setOpen(false);
  }

  function saveSettings() {
    const next = parseIncomeDisplayRatio(draft);
    if (next === null) {
      setActiveTab("basic");
      setError("请输入 0 到 1 之间的比例。");
      return;
    }
    try {
      window.localStorage.setItem(INCOME_DISPLAY_RATIO_KEY, String(next));
      window.localStorage.setItem(INCLUDE_LOBBY_STATS_KEY, draftIncludeLobby ? "1" : "0");
      window.localStorage.setItem(UI_STYLE_KEY, draftStyle);
      window.localStorage.setItem(APPLE_PALETTE_KEY, draftPalette);
      const committedFestival = saveFestivalDecor(draftFestival, window.localStorage);
      if (draftThemeMode === "system") {
        window.localStorage.removeItem(COLOR_THEME_KEY);
      } else {
        window.localStorage.setItem(COLOR_THEME_KEY, draftThemeMode);
      }
      savedAppearanceRef.current = {
        style: draftStyle,
        applePalette: draftPalette,
        themeMode: draftThemeMode,
        festival: committedFestival,
      };
      setSavedStyle(draftStyle);
      setSavedPalette(draftPalette);
      setSavedThemeMode(draftThemeMode);
      setSavedFestival(committedFestival);
      applyUiAppearance(draftStyle, draftPalette);
      setResolvedTheme(applyThemePreference(draftThemeMode));
      committedRef.current = true;
      onSave({ ratio: next, includeLobby: draftIncludeLobby });
      dialog.current?.close();
    } catch {
      setError("浏览器未允许保存，请启用本地存储后重试。");
    }
  }

  const activeFestivalMeta = getFestivalThemeMeta(draftFestival.theme);
  const activeMenuMeta =
    SETTINGS_MENU_ITEMS.find((item) => item.id === activeTab) ?? SETTINGS_MENU_ITEMS[0];

  const themeBadgeLabel =
    savedThemeMode === "system"
      ? `自动 · ${resolvedTheme === "dark" ? "深色" : "浅色"}`
      : savedThemeMode === "dark"
        ? "深色"
        : "浅色";

  return (
    <>
      <button
        className="sidebar-settings-button"
        type="button"
        aria-label="设置"
        title="外观、深色模式与统计设置"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          committedRef.current = false;
          const latestFestival = readFestivalDecor(window.localStorage);
          savedAppearanceRef.current = {
            ...savedAppearanceRef.current,
            festival: latestFestival,
          };
          setSavedFestival(latestFestival);
          setDraft(String(ratio));
          setDraftIncludeLobby(includeLobby);
          setDraftStyle(savedStyle);
          setDraftPalette(savedPalette);
          setDraftThemeMode(savedThemeMode);
          setDraftFestival(latestFestival);
          setError("");
          setOpen(true);
          dialog.current?.showModal();
          dialog.current?.focus({ preventScroll: true });
        }}
      >
        <Settings size={18} aria-hidden="true" />
        <span className="sidebar-settings-label">设置</span>
        <em className="sidebar-settings-pill">{themeBadgeLabel}</em>
      </button>
      <dialog
        ref={dialog}
        tabIndex={-1}
        className="income-settings-dialog"
        aria-labelledby="income-settings-title"
        onClose={handleDialogClose}
        onClick={(event) => {
          if (event.target === dialog.current) {
            dialog.current?.close();
          }
        }}
      >
        <form
          className="settings-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            saveSettings();
          }}
        >
          <div className="settings-shell">
            <aside className="settings-sidebar" aria-label="偏好设置侧边栏">
              <div className="settings-sidebar-brand">
                <h2 id="income-settings-title">偏好设置</h2>
                <p className="settings-sidebar-caption">系统与个性化配置</p>
              </div>

              <nav
                className="settings-menu-sidebar"
                role="tablist"
                aria-orientation="vertical"
                aria-label="偏好设置菜单"
              >
                {SETTINGS_MENU_ITEMS.map((item) => {
                  const isActive = activeTab === item.id;
                  const Icon =
                    item.id === "basic"
                      ? SlidersHorizontal
                      : item.id === "appearance"
                        ? Palette
                        : item.id === "festival"
                          ? Sparkles
                          : Info;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className={`settings-nav-item ${isActive ? "is-active" : ""}`}
                      onClick={() => setActiveTab(item.id)}
                    >
                      <Icon size={17} aria-hidden="true" />
                      <span className="settings-nav-copy">
                        <strong>{item.label}</strong>
                        <small>{item.desc}</small>
                      </span>
                      {item.id === "festival" && draftFestival.enabled ? (
                        <em
                          className="settings-menu-dot"
                          style={{ background: activeFestivalMeta.swatch }}
                          aria-hidden="true"
                        />
                      ) : null}
                    </button>
                  );
                })}
              </nav>

              <div className="settings-sidebar-foot">
                <span>Luoyue MCDevManager</span>
              </div>
            </aside>

            <div className="settings-main">
              <header className="income-settings-header">
                <div className="settings-header-copy">
                  <h3>{activeMenuMeta.label}</h3>
                  <p className="income-settings-subtitle">{activeMenuMeta.subtitle}</p>
                </div>
                <button
                  className="icon-button"
                  type="button"
                  aria-label="关闭设置"
                  title="关闭设置"
                  onClick={() => dialog.current?.close()}
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </header>

              <div className="settings-body">
            {/* TAB 1: 基本功能 */}
            <section
              className="settings-group"
              aria-label="收益统计设置"
              hidden={activeTab !== "basic"}
            >
              <div className="settings-section-head">
                <span className="settings-section-title">
                  <Coins size={14} aria-hidden="true" />
                  收益统计与换算
                </span>
                <small>控制统计范围与钻石折现比例</small>
              </div>
              <div className="settings-card">
                <div className="settings-toggle-row">
                  <div className="settings-toggle-copy">
                    <div className="settings-toggle-title-line">
                      <strong>统计联大商品</strong>
                      <em className={`settings-state-tag ${draftIncludeLobby ? "is-on" : ""}`}>
                        {draftIncludeLobby ? "已开启" : "已关闭"}
                      </em>
                    </div>
                    <small>
                      默认关闭。关闭后首页、每日收入、周期现金收益与模组分析均不统计联大商品，并隐藏常规与联大比例条（其他比例条照常显示）。
                    </small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draftIncludeLobby}
                    aria-label="是否统计联大商品"
                    className={`settings-pill-switch ${draftIncludeLobby ? "is-on" : ""}`}
                    onClick={() => setDraftIncludeLobby((prev) => !prev)}
                  >
                    <span className="settings-pill-thumb" aria-hidden="true" />
                  </button>
                </div>

                <div className="settings-sub-divider">
                  <label className="income-ratio-field" htmlFor="income-display-ratio">
                    <span className="settings-ratio-copy">
                      <strong>金额显示比例</strong>
                      <small>用于钻石流水折算预计人民币（范围 0 ~ 1）</small>
                    </span>
                    <input
                      ref={input}
                      id="income-display-ratio"
                      type="number"
                      inputMode="decimal"
                      min="0"
                      max="1"
                      step="0.01"
                      required
                      value={draft}
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? "income-settings-error" : undefined}
                      onChange={(event) => {
                        setDraft(event.target.value);
                        setError("");
                      }}
                    />
                  </label>
                  <div className="income-ratio-presets" role="group" aria-label="常用比例快捷选择">
                    {[
                      { value: "0.28", label: "0.28" },
                      { value: "0.33", label: "0.33 默认" },
                      { value: "0.34", label: "0.34 常规" },
                      { value: "1", label: "1.00 流水" },
                    ].map((preset) => (
                      <button
                        key={preset.value}
                        type="button"
                        className={Number(draft) === Number(preset.value) ? "is-active" : ""}
                        onClick={() => {
                          setDraft(preset.value);
                          setError("");
                        }}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </section>

            <section
              className="settings-group"
              aria-label="存储与缓存清理"
              hidden={activeTab !== "basic"}
            >
              <div className="settings-section-head">
                <span className="settings-section-title">
                  <HardDrive size={14} aria-hidden="true" />
                  清除缓存与空间释放
                </span>
                <small>仅清理根目录缓存、运行日志与工具临时目录，不删除作品与启动器</small>
              </div>
              <div className="settings-card settings-cache-card">
                <div className="settings-cache-summary">
                  <div className="settings-cache-total">
                    <span>可释放缓存空间</span>
                    <strong>{cacheLoading ? "扫描中…" : formatCacheSize(cacheTotalBytes)}</strong>
                  </div>
                  <div className="settings-cache-actions">
                    <button
                      type="button"
                      className="settings-cache-refresh"
                      disabled={cacheLoading || cacheClearing}
                      onClick={() => void scanLocalCache(false)}
                    >
                      <RefreshCw size={13} className={cacheLoading ? "is-spinning" : ""} aria-hidden="true" />
                      重新扫描
                    </button>
                    <button
                      type="button"
                      className="settings-cache-clear-btn"
                      disabled={cacheLoading || cacheClearing || cacheTotalBytes === 0}
                      onClick={() => void handleClearCache()}
                    >
                      {cacheClearing ? (
                        <Loader2 size={13} className="is-spinning" aria-hidden="true" />
                      ) : (
                        <Trash2 size={13} aria-hidden="true" />
                      )}
                      {cacheClearing ? "清理中…" : "一键清除缓存"}
                    </button>
                  </div>
                </div>

                {cacheItems.length > 0 ? (
                  <div className="settings-cache-list">
                    {cacheItems.map((bucket) => (
                      <div className="settings-cache-row" key={bucket.id}>
                        <div className="settings-cache-row-copy">
                          <strong>{bucket.label}</strong>
                          <small>{bucket.pathHint}</small>
                        </div>
                        <div className="settings-cache-row-right">
                          <span className="settings-cache-size">{formatCacheSize(bucket.bytes)}</span>
                          <button
                            type="button"
                            className="settings-cache-item-btn"
                            disabled={cacheClearing || bucket.bytes === 0}
                            onClick={() => void handleClearCache([bucket.id])}
                          >
                            清理
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}

                {cacheMessage ? (
                  <p className="settings-cache-feedback is-ok" role="status">
                    {cacheMessage}
                  </p>
                ) : null}
                {cacheError ? (
                  <p className="settings-cache-feedback is-err" role="alert">
                    {cacheError}
                  </p>
                ) : null}
              </div>
            </section>

            {/* TAB 2: 界面外观 */}
            <section
              className="settings-group"
              aria-label="深色模式"
              hidden={activeTab !== "appearance"}
            >
              <div className="settings-section-head">
                <span className="settings-section-title">
                  <Moon size={14} aria-hidden="true" />
                  深浅外观
                </span>
                <small>点击实时预览，取消将自动还原</small>
              </div>
              <div className="settings-card">
                <div className="settings-theme-segment" role="radiogroup" aria-label="深色模式设置">
                  {[
                    { id: "light" as const, label: "浅色模式", icon: Sun },
                    { id: "dark" as const, label: "深色模式", icon: Moon },
                    { id: "system" as const, label: "跟随系统", icon: Monitor },
                  ].map((item) => {
                    const Icon = item.icon;
                    const active = draftThemeMode === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`settings-theme-option ${active ? "is-selected" : ""}`}
                        onClick={() => previewThemeMode(item.id)}
                      >
                        <Icon size={15} aria-hidden="true" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            <section
              className="settings-group"
              aria-label="界面风格"
              hidden={activeTab !== "appearance"}
            >
              <div className="settings-section-head">
                <span className="settings-section-title">
                  <Palette size={14} aria-hidden="true" />
                  界面风格
                </span>
                <small>{UI_STYLE_OPTIONS.length} 套设计体系 · 全适配深浅模式</small>
              </div>
              <div className="settings-card">
                <div className="ui-style-grid" role="radiogroup" aria-label="选择界面风格">
                  {UI_STYLE_OPTIONS.map((option) => {
                    const isSelected = draftStyle === option.id;
                    const isFeatured = option.id === "mc";
                    return (
                      <button
                        key={option.id}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        className={`ui-style-card ${isSelected ? "is-selected" : ""} ${isFeatured ? "is-featured-mc" : ""}`}
                        onClick={() => previewStyle(option.id)}
                      >
                        <span className={`ui-style-mini is-${option.id}`} aria-hidden="true">
                          <span className="ui-style-mini-top">
                            <i />
                            <i />
                            <i />
                          </span>
                          <span className="ui-style-mini-body">
                            <span className="ui-style-mini-nav">
                              <i />
                              <i />
                            </span>
                            <span className="ui-style-mini-cards">
                              <span className="ui-style-mini-card">
                                <i />
                                <i />
                              </span>
                            </span>
                          </span>
                        </span>
                        <span className="ui-style-meta">
                          <span className="ui-style-name-row">
                            <span className="ui-style-title-wrap">
                              <strong>{option.name}</strong>
                              {isFeatured ? <em className="ui-style-mc-badge">MC 专属</em> : null}
                            </span>
                            {isSelected ? (
                              <span className="ui-style-check" aria-hidden="true">
                                <Check size={11} strokeWidth={3} />
                              </span>
                            ) : null}
                          </span>
                          <small>{option.tagline}</small>
                        </span>
                      </button>
                    );
                  })}
                </div>

                {draftStyle === "apple" ? (
                  <div className="settings-sub-divider">
                    <div className="settings-inline-head">
                      <span>苹果主题色调</span>
                      <small>保持同一套 Apple HIG 规范</small>
                    </div>
                    <div className="apple-palette-row" role="radiogroup" aria-label="选择苹果主题分支">
                      {APPLE_PALETTE_OPTIONS.map((palette) => {
                        const isSelected = draftPalette === palette.id;
                        return (
                          <button
                            key={palette.id}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            className={`apple-palette-pill ${isSelected ? "is-selected" : ""}`}
                            onClick={() => previewPalette(palette.id)}
                          >
                            <span
                              className="apple-palette-dot"
                              aria-hidden="true"
                              style={{ background: palette.swatch }}
                            />
                            <span>{palette.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            </section>

            {/* TAB 3: 节日彩蛋 */}
            <section
              className="settings-group"
              aria-label="节日彩蛋装饰"
              hidden={activeTab !== "festival"}
            >
              <div className="settings-section-head">
                <span className="settings-section-title">
                  <Sparkles size={14} aria-hidden="true" />
                  节日彩蛋装饰
                </span>
                <small>圣诞 · 万圣 · 春节 · 中秋 · 实时预览，全项可自选</small>
              </div>
              <div className="settings-card">
                <div className="settings-toggle-row">
                  <div className="settings-toggle-copy">
                    <div className="settings-toggle-title-line">
                      <strong>开启节日装饰效果</strong>
                      <em className={`settings-state-tag ${draftFestival.enabled ? "is-on" : ""}`}>
                        {draftFestival.enabled ? `已开启 · ${activeFestivalMeta.name}` : "已关闭"}
                      </em>
                    </div>
                    <small>
                      在页面叠加交互式节日场景、顶部挂饰、底部吉祥物、角落摆件与天空巡游，不遮挡鼠标点击。
                    </small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draftFestival.enabled}
                    aria-label="是否开启节日装饰效果"
                    className={`settings-pill-switch ${draftFestival.enabled ? "is-on" : ""}`}
                    onClick={() => previewFestival({ enabled: !draftFestival.enabled })}
                  >
                    <span className="settings-pill-thumb" aria-hidden="true" />
                  </button>
                </div>

                <div className="settings-sub-divider festival-theme-section">
                  <div className="settings-inline-head">
                    <span>选择节日主题</span>
                    <small>点击卡片即可切换并实时预览</small>
                  </div>
                  <div className="festival-theme-grid" role="radiogroup" aria-label="选择节日主题">
                    {FESTIVAL_THEMES.map((item) => {
                      const isSelected = draftFestival.theme === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          className={`festival-theme-card ${isSelected ? "is-selected" : ""}`}
                          onClick={() => previewFestival({ theme: item.id, enabled: true })}
                        >
                          <span className="festival-theme-head">
                            <span className="festival-theme-title">
                              <span
                                className="festival-theme-dot"
                                aria-hidden="true"
                                style={{ background: item.swatch }}
                              />
                              <strong>{item.name}</strong>
                            </span>
                            {isSelected ? (
                              <span className="ui-style-check" aria-hidden="true">
                                <Check size={11} strokeWidth={3} />
                              </span>
                            ) : null}
                          </span>
                          <small>{item.tagline}</small>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {draftFestival.enabled ? (
                  <div className="settings-sub-divider christmas-settings-sub">
                    <div
                      className="christmas-sub-grid"
                      role="group"
                      aria-label={`${activeFestivalMeta.name}装饰元素开关`}
                    >
                      {(
                        [
                          { key: "particles", label: activeFestivalMeta.toggleLabels.particles },
                          { key: "topDecor", label: activeFestivalMeta.toggleLabels.topDecor },
                          { key: "bottomDecor", label: activeFestivalMeta.toggleLabels.bottomDecor },
                          { key: "cornerDecor", label: activeFestivalMeta.toggleLabels.cornerDecor },
                          { key: "flyby", label: activeFestivalMeta.toggleLabels.flyby },
                          { key: "music", label: activeFestivalMeta.toggleLabels.music },
                        ] as const
                      ).map((item) => {
                        const on = draftFestival[item.key];
                        return (
                          <button
                            key={item.key}
                            type="button"
                            aria-pressed={on}
                            className={`christmas-chip-toggle ${on ? "is-on" : ""}`}
                            onClick={() => previewFestival({ [item.key]: !on })}
                          >
                            <span>{item.label}</span>
                            <em>{on ? "开" : "关"}</em>
                          </button>
                        );
                      })}
                    </div>

                    {draftFestival.particles ? (
                      <div className="christmas-density-row">
                        <span>{activeFestivalMeta.densityTitle}</span>
                        <div
                          className="income-ratio-presets"
                          role="radiogroup"
                          aria-label={activeFestivalMeta.densityTitle}
                        >
                          {(["light", "medium", "heavy"] as const).map((level: FestivalDensity) => (
                            <button
                              key={level}
                              type="button"
                              role="radio"
                              aria-checked={draftFestival.density === level}
                              className={draftFestival.density === level ? "is-active" : ""}
                              onClick={() => previewFestival({ density: level })}
                            >
                              {activeFestivalMeta.densityLabels[level]}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {draftFestival.flyby ? (
                      <div className="christmas-summon-row">
                        <button
                          type="button"
                          className="christmas-summon-btn"
                          onClick={() => summonFestivalFlyby()}
                        >
                          <Sparkles size={13} aria-hidden="true" />
                          {activeFestivalMeta.summonLabel}
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </section>

            {/* TAB 4: 杂项信息 */}
            <section
              className="settings-group"
              aria-label="作者与项目信息"
              hidden={activeTab !== "about"}
            >
              <div className="settings-section-head">
                <span className="settings-section-title">
                  <UserRound size={14} aria-hidden="true" />
                  作者与开源信息
                </span>
                <small>Luoyue MCDevManager Web · 开源项目</small>
              </div>
              <div className="settings-card about-hero-card">
                <div className="about-project-head">
                  <div>
                    <strong>Luoyue MCDevManager Web</strong>
                    <p>
                      面向《我的世界》中国版开发者的本地化收益分析、发布管理与离线创作工具箱。
                    </p>
                  </div>
                  <span className="about-oss-badge">
                    <Heart size={11} aria-hidden="true" />
                    开源项目
                  </span>
                </div>

                <div className="about-author-grid">
                  <div className="about-author-tile">
                    <span>作者</span>
                    <strong>落月 / 小阮</strong>
                  </div>
                  <a
                    className="about-author-tile is-link"
                    href="https://space.bilibili.com/1066258842"
                    target="_blank"
                    rel="noopener noreferrer"
                    title="前往 B站 查看 落月_Luoyue 主页"
                  >
                    <span>哔哩哔哩 (B站)</span>
                    <strong>
                      落月_Luoyue
                      <ExternalLink size={12} aria-hidden="true" />
                    </strong>
                  </a>
                  <a
                    className="about-author-tile is-link"
                    href="https://github.com/yueluo865-bit"
                    target="_blank"
                    rel="noopener noreferrer"
                    title="前往 GitHub 查看 yueluo865-bit"
                  >
                    <span>GitHub</span>
                    <strong>
                      yueluo865-bit
                      <ExternalLink size={12} aria-hidden="true" />
                    </strong>
                  </a>
                </div>

                <figure className="about-mascot-showcase" aria-label="落月小彩蛋">
                  <img
                    src="/images/opensource-mascot.jpg"
                    alt="哈？"
                    width={800}
                    height={703}
                    loading="lazy"
                    decoding="async"
                  />
                </figure>
              </div>
            </section>

            <section
              className="settings-group"
              aria-label="数据与功能来源"
              hidden={activeTab !== "about"}
            >
              <div className="settings-section-head">
                <span className="settings-section-title">
                  <Layers size={14} aria-hidden="true" />
                  数据与工具来源
                </span>
                <small>官方接口、参考项目与内置引擎致谢</small>
              </div>
              <div className="settings-card about-source-list">
                {ABOUT_SOURCES.map((src) => (
                  <div className="about-source-row" key={src.name}>
                    <div className="about-source-top">
                      <div className="about-source-title">
                        <strong>{src.name}</strong>
                        <em className="about-source-tag">{src.tag}</em>
                      </div>
                      {src.href ? (
                        <a
                          className="about-source-link"
                          href={src.href}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          访问
                          <ExternalLink size={11} aria-hidden="true" />
                        </a>
                      ) : null}
                    </div>
                    <p>{src.desc}</p>
                  </div>
                ))}
              </div>
            </section>

            <section
              className="settings-group"
              aria-label="开源技术栈"
              hidden={activeTab !== "about"}
            >
              <div className="settings-section-head">
                <span className="settings-section-title">
                  <Code2 size={14} aria-hidden="true" />
                  核心开源依赖
                </span>
                <small>感谢以下开源社区组件</small>
              </div>
              <div className="settings-card about-stack-card">
                <div className="about-stack-grid">
                  {ABOUT_OSS_STACK.map((dep) => (
                    <div className="about-stack-chip" key={dep.name}>
                      <div className="about-stack-top">
                        <strong>{dep.name}</strong>
                        <em>{dep.license}</em>
                      </div>
                      <span>{dep.role}</span>
                    </div>
                  ))}
                </div>
                <p className="about-disclaimer">
                  本地优先说明：本工具运行于本机服务，Cookie 登录态仅保存在本机 HttpOnly 会话中，不向任何第三方上传账号或收益数据；估算口径仅供参考，最终金额以网易官方结算为准。
                </p>
              </div>
            </section>
              </div>

              {error ? (
                <p id="income-settings-error" className="income-settings-error" role="alert">
                  {error}
                </p>
              ) : null}

              <footer className="income-settings-actions">
                <button
                  className="income-settings-cancel"
                  type="button"
                  onClick={() => dialog.current?.close()}
                >
                  取消
                </button>
                <button className="income-settings-save" type="submit">
                  保存设置
                </button>
              </footer>
            </div>
          </div>
        </form>
      </dialog>
    </>
  );
}
