"use client";

import { useEffect, useState } from "react";
import {
  ArrowRight,
  Download,
  Eye,
  History,
  KeyRound,
  Loader2,
  LockKeyhole,
  Moon,
  RefreshCw,
  ServerCog,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  WalletCards,
  Wrench,
  X,
} from "lucide-react";
import { COLOR_THEME_KEY, resolveColorTheme, type ColorTheme } from "../../lib/color-theme";
import {
  formatAccountSubtitle,
  formatLoginSourceLabel,
  formatRelativeLoginTime,
  getAccountInitials,
  shortStableHash,
  type SavedAccountSummary,
} from "../../lib/saved-accounts";
import { integrationEndpoints } from "../mcdev/types";
import { LiquidGlassEffects, StatusTile } from "./dashboard-widgets";

export type AuthLoginTab = "official" | "cookie";

const AVATAR_TONES = ["blue", "teal", "amber", "violet", "rose", "emerald"] as const;

export function AccountHistoryAvatar({
  account,
  size = "md",
}: {
  account: Pick<SavedAccountSummary, "id" | "nickname" | "avatarUrl">;
  size?: "sm" | "md";
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [account.avatarUrl]);

  const toneIndex = parseInt(shortStableHash(account.id).slice(0, 4), 16) % AVATAR_TONES.length;
  const tone = AVATAR_TONES[Number.isFinite(toneIndex) ? toneIndex : 0];

  return (
    <span
      className={`auth-recent-avatar is-${size} tone-${tone}`}
      aria-hidden="true"
    >
      {account.avatarUrl && !imgFailed ? (
        <img
          src={account.avatarUrl}
          alt=""
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImgFailed(true)}
        />
      ) : (
        getAccountInitials(account.nickname)
      )}
    </span>
  );
}

function AuthThemeToggle() {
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
    syncTheme();
    media.addEventListener("change", syncTheme);
    return () => media.removeEventListener("change", syncTheme);
  }, []);

  const toggle = () => {
    const next: ColorTheme = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    setTheme(next);
    try { localStorage.setItem(COLOR_THEME_KEY, next); } catch {}
  };

  return (
    <button
      className="auth-theme-toggle"
      type="button"
      aria-label={theme === "dark" ? "切换浅色模式" : "切换深色模式"}
      title={theme === "dark" ? "切换浅色模式" : "切换深色模式"}
      onClick={toggle}
    >
      {theme === "dark" ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
      <span>{theme === "dark" ? "浅色" : "深色"}</span>
    </button>
  );
}

export function AuthGate({
  cookieValue,
  error,
  notice,
  recentError = "",
  isBusy,
  isOfficialBusy,
  isReadingCookie,
  officialSupported,
  officialSupportReason,
  savedAccounts = [],
  switchingAccountId = null,
  removingAccountId = null,
  festivalEnabled = false,
  festivalShortName = "节日",
  festivalName = "节日装饰",
  onToggleFestival,
  onCookieValueChange,
  onSubmit,
  onOfficialLogin,
  onQuickOfficialLogin,
  onReadOfficialCookie,
  onCancelOfficial,
  onSwitchSavedAccount,
  onRemoveSavedAccount,
  onClearSavedAccounts,
  onEnterGuestTools,
}: {
  cookieValue: string;
  error: string;
  notice?: string;
  recentError?: string;
  isBusy: boolean;
  isOfficialBusy: boolean;
  isReadingCookie: boolean;
  officialSupported: boolean;
  officialSupportReason?: string;
  savedAccounts?: SavedAccountSummary[];
  switchingAccountId?: string | null;
  removingAccountId?: string | null;
  festivalEnabled?: boolean;
  festivalShortName?: string;
  festivalName?: string;
  onToggleFestival?: () => void;
  onCookieValueChange: (value: string) => void;
  onSubmit: () => void;
  onOfficialLogin: (options: { fresh: boolean }) => void;
  onQuickOfficialLogin: () => void;
  onReadOfficialCookie: () => void;
  onCancelOfficial: () => void;
  onSwitchSavedAccount?: (account: SavedAccountSummary) => void;
  onRemoveSavedAccount?: (account: SavedAccountSummary) => void;
  onClearSavedAccounts?: () => void;
  onEnterGuestTools: () => void;
}) {
  const [activeTab, setActiveTab] = useState<AuthLoginTab>(
    officialSupported ? "official" : "cookie",
  );
  const [freshSession, setFreshSession] = useState(true);
  const [showCookieGuide, setShowCookieGuide] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  // If capability check resolves asynchronously as unsupported, gently fall back to Cookie tab
  useEffect(() => {
    if (!officialSupported && activeTab === "official") {
      setActiveTab("cookie");
    }
  }, [officialSupported, activeTab]);

  useEffect(() => {
    if (savedAccounts.length === 0 && confirmClearAll) {
      setConfirmClearAll(false);
    }
  }, [savedAccounts.length, confirmClearAll]);

  const hasCookieInput = cookieValue.trim().length > 0;
  const isSwitchingAccount = Boolean(switchingAccountId);
  const anyBusy = isBusy || isOfficialBusy || isReadingCookie || isSwitchingAccount;

  return (
    <main className="auth-shell">
      <LiquidGlassEffects />
      <div className="auth-top-controls">
        {onToggleFestival ? (
          <button
            className={`auth-theme-toggle auth-christmas-toggle ${festivalEnabled ? "is-on" : ""}`}
            type="button"
            aria-pressed={festivalEnabled}
            aria-label={festivalEnabled ? `关闭${festivalName}装饰` : `开启${festivalName}装饰`}
            title={
              festivalEnabled
                ? `关闭${festivalName}装饰（可在设置 → 节日彩蛋切换圣诞/万圣/春节/中秋）`
                : `开启${festivalName}装饰（支持圣诞/万圣/春节/中秋）`
            }
            onClick={onToggleFestival}
          >
            <Sparkles size={15} aria-hidden="true" />
            <span>{festivalEnabled ? `${festivalShortName}开` : "节日"}</span>
          </button>
        ) : null}
        <AuthThemeToggle />
      </div>
      <section className="auth-hero">
        <div className="brand-block auth-brand">
          <div>
            <strong>
              Luoyue
              <span>MCDevManager</span>
            </strong>
          </div>
        </div>

        <div className="auth-copy">
          <span>必须登录自己的账号</span>
          <h1>Luoyue MCDevManager</h1>
          <p>依照公开接口经由Codex制作</p>
        </div>

        <div className="auth-status-grid" aria-label="真实数据接入要求">
          <StatusTile
            icon={LockKeyhole}
            title="登录态隔离"
            text="NTES_SESS 只写入 HttpOnly 会话 Cookie，前端脚本读不到。"
          />
          <StatusTile
            icon={ServerCog}
            title="服务端代理"
            text="官方接口统一由 /api/mcdev/* 代理，避免前端跨域和泄露登录态。"
          />
          <StatusTile
            icon={WalletCards}
            title="收益口径"
            text="周期按后台结算窗口滚动，月末约 9 天顺入下一期，普通资源周期收益按官方规则统计。"
          />
        </div>
      </section>

      <section className="auth-card" aria-label="开发者账号登录">
        <header>
          <span>Account Login</span>
          <h2>开发者账号登录</h2>
          <p>
            {activeTab === "official"
              ? "通过本机原生官方窗口直接登录网易开发者后台，支持账号密码、短信验证与扫码。"
              : "支持一键从官方平台窗口读取 Cookie，或手动粘贴自己的 NTES_SESS / 完整 Cookie。"}
          </p>
          <div className="auth-trust-pills" aria-label="安全机制">
            <span><LockKeyhole size={12} aria-hidden="true" />HttpOnly 会话隔离</span>
            <span><ServerCog size={12} aria-hidden="true" />本地服务端代理</span>
          </div>
        </header>

        {savedAccounts.length > 0 ? (
          <>
            <section className="auth-recent-accounts" aria-label="最近登录账号">
              <div className="auth-recent-head">
                <div className="auth-recent-title">
                  <History size={14} aria-hidden="true" />
                  <strong>最近登录账号</strong>
                  <span className="auth-recent-count">{savedAccounts.length}</span>
                </div>
                {onClearSavedAccounts ? (
                  confirmClearAll ? (
                    <div className="auth-recent-clear-group">
                      <button
                        type="button"
                        className="auth-recent-clear-btn is-confirm"
                        disabled={anyBusy}
                        onClick={() => {
                          setConfirmClearAll(false);
                          onClearSavedAccounts();
                        }}
                      >
                        确认清空
                      </button>
                      <button
                        type="button"
                        className="auth-recent-clear-btn"
                        disabled={anyBusy}
                        onClick={() => setConfirmClearAll(false)}
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="auth-recent-clear-btn"
                      disabled={anyBusy}
                      title="清空本机保存的历史登录账号"
                      onClick={() => setConfirmClearAll(true)}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                      清空
                    </button>
                  )
                ) : null}
              </div>

              <ul className="auth-recent-list" aria-label="点击账号快速切换登录">
                {savedAccounts.map((account, index) => {
                  const isThisSwitching = switchingAccountId === account.id;
                  const isThisRemoving = removingAccountId === account.id;
                  const subtitle = formatAccountSubtitle(account);
                  const relTime = formatRelativeLoginTime(account.lastLoginAt);
                  const sourceLabel = formatLoginSourceLabel(account.loginSource);
                  return (
                    <li
                      key={account.id}
                      className={`auth-recent-item ${isThisSwitching ? "is-switching" : ""} ${account.expired ? "is-expired" : ""}`}
                    >
                      <button
                        type="button"
                        className="auth-recent-main"
                        disabled={anyBusy || isThisRemoving}
                        title={
                          account.expired
                            ? `重新验证或登录 ${account.nickname}`
                            : `快速切换到 ${account.nickname}`
                        }
                        onClick={() => onSwitchSavedAccount?.(account)}
                      >
                        <AccountHistoryAvatar account={account} size="md" />
                        <span className="auth-recent-info">
                          <span className="auth-recent-name-row">
                            <strong>{account.nickname}</strong>
                            {account.expired ? (
                              <em className="auth-recent-badge is-expired">已过期</em>
                            ) : index === 0 ? (
                              <em className="auth-recent-badge is-latest">上次登录</em>
                            ) : null}
                          </span>
                          <span className="auth-recent-meta">
                            <span>{subtitle}</span>
                            {relTime ? (
                              <>
                                <i aria-hidden="true">·</i>
                                <span>{relTime}</span>
                              </>
                            ) : null}
                            <i aria-hidden="true">·</i>
                            <span>{sourceLabel}</span>
                          </span>
                        </span>
                        <span className="auth-recent-action">
                          {isThisSwitching ? (
                            <>
                              <Loader2 size={14} className="is-spinning" aria-hidden="true" />
                              <span>切换中</span>
                            </>
                          ) : account.expired ? (
                            <>
                              <RefreshCw size={13} aria-hidden="true" />
                              <span>重试</span>
                            </>
                          ) : (
                            <>
                              <span>登录</span>
                              <ArrowRight size={13} aria-hidden="true" />
                            </>
                          )}
                        </span>
                      </button>
                      {onRemoveSavedAccount ? (
                        <button
                          type="button"
                          className="auth-recent-remove"
                          disabled={anyBusy || isThisRemoving}
                          title={`移除 ${account.nickname} 的历史记录`}
                          aria-label={`移除 ${account.nickname} 的历史记录`}
                          onClick={() => onRemoveSavedAccount(account)}
                        >
                          {isThisRemoving ? (
                            <Loader2 size={13} className="is-spinning" aria-hidden="true" />
                          ) : (
                            <X size={14} aria-hidden="true" />
                          )}
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>

              {recentError ? (
                <p className="auth-recent-alert" role="alert" aria-live="polite">
                  {recentError}
                </p>
              ) : null}
            </section>

            <div className="auth-section-divider" role="separator">
              <span>或登录其他账号</span>
            </div>
          </>
        ) : null}

        <div className="auth-tabs" role="tablist" aria-label="登录方式">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "official"}
            className={`auth-tab-control ${activeTab === "official" ? "is-selected" : ""}`}
            disabled={!officialSupported || anyBusy}
            title={officialSupported ? "弹出网易官方登录窗口输入账号密码" : officialSupportReason || "当前系统不支持"}
            onClick={() => setActiveTab("official")}
          >
            <KeyRound size={16} aria-hidden="true" />
            账号密码登录
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "cookie"}
            className={`auth-tab-control ${activeTab === "cookie" ? "is-selected" : ""}`}
            disabled={anyBusy}
            onClick={() => setActiveTab("cookie")}
          >
            <LockKeyhole size={16} aria-hidden="true" />
            Cookie 登录
          </button>
        </div>

        {activeTab === "official" ? (
          <div className="auth-form auth-official-panel">
            <div className="auth-official-card">
              <div className="auth-official-card-head">
                <Sparkles size={16} aria-hidden="true" />
                <strong>网易官方登录窗口（免手动复制 Cookie）</strong>
              </div>
              <p>
                点击下方按钮后，将在本机弹出一个原生独立窗口加载网易官方开平页面（<code>mcdev.webapp.163.com</code>）。你直接在官方页输入网易账号与密码（支持滑块、短信验证与扫码），密码不经过本应用代码，登录成功后窗口自动关闭并进入工作台。
              </p>
              <label className="auth-official-check">
                <input
                  type="checkbox"
                  checked={freshSession}
                  disabled={anyBusy}
                  onChange={(e) => setFreshSession(e.target.checked)}
                />
                <span>打开前清空上次官方窗口登录记录（切换其他账号时保持勾选）</span>
              </label>
            </div>

            <p
              className={`input-ready ${error ? "is-error" : isOfficialBusy || notice ? "is-ready" : ""}`}
              role={error ? "alert" : undefined}
              aria-live="polite"
            >
              {isOfficialBusy
                ? "已弹出网易官方登录窗口，请在窗口内完成登录（校验通过后将自动关闭并返回）…"
                : error || notice || "准备就绪，点击下方按钮即可打开网易官方登录窗口。"}
            </p>

            <div className="auth-official-actions">
              <button
                className="primary-action auth-submit"
                type="button"
                disabled={anyBusy || !officialSupported}
                onClick={() => onOfficialLogin({ fresh: freshSession })}
              >
                {isOfficialBusy ? (
                  <Loader2 size={17} className="is-spinning" aria-hidden="true" />
                ) : (
                  <KeyRound size={17} aria-hidden="true" />
                )}
                {isOfficialBusy ? "等待官方窗口完成登录…" : "打开网易官方登录窗口"}
              </button>

              {isOfficialBusy ? (
                <button
                  type="button"
                  className="auth-secondary-btn is-danger"
                  onClick={onCancelOfficial}
                >
                  <X size={15} aria-hidden="true" />
                  取消等待并关闭窗口
                </button>
              ) : (
                <button
                  type="button"
                  className="auth-secondary-btn"
                  disabled={anyBusy || !officialSupported}
                  onClick={onQuickOfficialLogin}
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  快速复用上次官方窗口会话
                </button>
              )}
            </div>
          </div>
        ) : (
          <form
            className="auth-form"
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit();
            }}
          >
            <div className="auth-cookie-field">
              <div className="auth-cookie-label-row">
                <label htmlFor="auth-cookie-input">NTES_SESS 或完整 Cookie</label>
              </div>
              <div className="auth-cookie-composer">
                <textarea
                  id="auth-cookie-input"
                  placeholder="粘贴自己的 NTES_SESS=... 或完整 Cookie，或直接点左下角一键读取官方平台 Cookie"
                  rows={4}
                  value={cookieValue}
                  onChange={(event) => onCookieValueChange(event.target.value)}
                  onKeyDown={(event) => {
                    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                      event.preventDefault();
                      onSubmit();
                    }
                  }}
                />
                <div className="auth-cookie-toolbar">
                  <div className="auth-cookie-read-actions">
                    {officialSupported ? (
                      <>
                        <button
                          type="button"
                          className="auth-read-cookie-btn"
                          disabled={anyBusy}
                          onClick={onReadOfficialCookie}
                        >
                          {isReadingCookie ? (
                            <Loader2 size={14} className="is-spinning" aria-hidden="true" />
                          ) : (
                            <Download size={14} aria-hidden="true" />
                          )}
                          {isReadingCookie ? "正在读取官方平台…" : "一键读取官方平台 Cookie"}
                        </button>
                        {isReadingCookie ? (
                          <button
                            type="button"
                            className="auth-read-cookie-cancel"
                            onClick={onCancelOfficial}
                          >
                            取消
                          </button>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className={`auth-cookie-guide-toggle ${showCookieGuide ? "is-open" : ""}`}
                    aria-expanded={showCookieGuide}
                    onClick={() => setShowCookieGuide((prev) => !prev)}
                  >
                    <Eye size={14} aria-hidden="true" />
                    {showCookieGuide ? "收起教程" : "获取教程"}
                  </button>
                </div>
              </div>
            </div>

            {showCookieGuide ? <CookieGuide /> : null}

            <p className="form-help">
              点击输入框下方“一键读取官方平台 Cookie”会自动读取或弹窗获取 <code>NTES_SESS</code>；提交时将请求 <code>users/me</code> 校验，也可按 <kbd>Ctrl/⌘ + Enter</kbd> 提交。
            </p>
            <p
              className={`input-ready ${error ? "is-error" : hasCookieInput || notice ? "is-ready" : ""}`}
              role={error ? "alert" : undefined}
              aria-live="polite"
            >
              {isBusy
                ? "正在请求网易 users/me 校验，并确认本地会话写入…"
                : isReadingCookie
                  ? "正在读取本机官方平台 Cookie（若暂无登录态将弹出官方登录窗口）…"
                  : error ||
                    notice ||
                    (hasCookieInput ? "已识别输入内容，可以开始校验。" : "等待读取或粘贴 NTES_SESS / 完整 Cookie。")}
            </p>
            <button
              className="primary-action auth-submit"
              type="submit"
              disabled={anyBusy}
            >
              <ShieldCheck size={17} aria-hidden="true" />
              {isBusy ? "正在校验" : hasCookieInput ? "登录并同步我的数据" : "粘贴 Cookie 后点击校验"}
            </button>
          </form>
        )}

        <div className="auth-guest-entry">
          <div className="auth-guest-copy">
            <strong>
              <Wrench size={14} aria-hidden="true" />
              不登录，仅使用本地杂项工具
            </strong>
            <span>免登直接使用：存档转换 · 自测打包 · 素材调整 · 立体文字</span>
          </div>
          <button
            type="button"
            className="auth-guest-btn"
            disabled={anyBusy}
            onClick={onEnterGuestTools}
          >
            直接进入
            <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>

        <div className="endpoint-panel">
          <div>
            <span>源码中确认的接口线索</span>
            <strong>来自 `shared/src/commonMain/kotlin/.../data/api/*.kt`</strong>
          </div>
          <div className="endpoint-list">
            {integrationEndpoints.map((endpoint) => (
              <code key={`${endpoint.method}-${endpoint.path}`}>
                <em>{endpoint.method}</em>
                <span>
                  {endpoint.label} · {endpoint.path}
                </span>
              </code>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}

function CookieGuide() {
  const platformGuides = [
    {
      platform: "Windows",
      image: "/cookie-guides/windows.svg",
      hint: "Chrome / Edge",
      steps: [
        "打开官方开发者后台并完成登录。",
        "按 F12，切到 Application。",
        "左侧 Storage 里展开 Cookies，选择 mcdev.webapp.163.com 或 .163.com。",
        "复制 NTES_SESS 的值；失败时复制完整 Cookie。",
      ],
    },
    {
      platform: "macOS",
      image: "/cookie-guides/macos.svg",
      hint: "Safari / Chrome",
      steps: [
        "Safari 先到设置里打开“在菜单栏中显示开发菜单”。",
        "登录官方后台后，点菜单栏“开发”并打开 Web 检查器。",
        "进入“储存空间”或 Chrome 的 Application。",
        "在 Cookie 表里复制 NTES_SESS 或完整 Cookie。",
      ],
    },
    {
      platform: "Linux",
      image: "/cookie-guides/linux.svg",
      hint: "Chrome / Chromium / Firefox",
      steps: [
        "登录官方后台。",
        "Chrome/Chromium 按 F12，Firefox 可按 Shift+F9 打开存储检查器。",
        "找到 Cookies 下的 mcdev.webapp.163.com 或 .163.com。",
        "复制 NTES_SESS；不行再复制同域完整 Cookie。",
      ],
    },
    {
      platform: "iOS",
      image: "/cookie-guides/ios.svg",
      hint: "推荐配合 Mac Safari",
      steps: [
        "iPhone 上用 Safari 登录官方后台。",
        "把 iPhone 用数据线连接 Mac，并信任这台电脑。",
        "Mac Safari 菜单栏打开“开发”，选择这台 iPhone 的页面。",
        "在储存空间 Cookie 里复制 NTES_SESS 或完整 Cookie。",
      ],
    },
    {
      platform: "安卓",
      image: "/cookie-guides/android.svg",
      hint: "推荐配合电脑 Chrome",
      steps: [
        "安卓 Chrome 登录官方后台。",
        "打开开发者选项与 USB 调试，连接电脑。",
        "电脑 Chrome 访问 chrome://inspect，检查手机上的页面。",
        "在 Application > Cookies 中复制 NTES_SESS 或完整 Cookie。",
      ],
    },
  ];

  return (
    <div className="cookie-guide">
      <div className="cookie-guide-head">
        <strong>Cookie 获取教程</strong>
        <span>不同设备入口不一样，最终目标都是拿到 <code>NTES_SESS</code> 或完整 Cookie。</span>
      </div>

      <div className="platform-guide-grid">
        {platformGuides.map((guide) => {
          return (
            <article className="platform-guide-card" key={guide.platform}>
              <img className="platform-image" src={guide.image} alt={`${guide.platform} Cookie 获取示意图`} />
              <header>
                <strong>{guide.platform}</strong>
                <span>{guide.hint}</span>
              </header>
              <ol>
                {guide.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </article>
          );
        })}
      </div>

      <div className="cookie-example">
        <strong>粘贴格式</strong>
        <code>NTES_SESS=你的值</code>
        <code>mcdev_cookie_id=...; NTES_SESS=...; P_INFO=...; S_INFO=...</code>
      </div>

    </div>
  );
}
