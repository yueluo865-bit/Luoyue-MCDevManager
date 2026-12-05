import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BarChart3, Clock, LayoutGrid, MapPin, Menu, MessageSquare, X } from "lucide-react";
import "../app/globals.css";
import "./android-adaptive.css";
import { installAndroidApiBridge } from "./api-bridge";
import Home from "../app/page";

// Install real API router + NetEase proxy + Download bridge BEFORE React renders
installAndroidApiBridge();

function AndroidMobileNavOverlay() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [hasDashboard, setHasDashboard] = useState(false);
  const [activeTitle, setActiveTitle] = useState("收益概览");
  const [weatherText, setWeatherText] = useState("");

  useEffect(() => {
    const syncDom = () => {
      const shell = document.querySelector(".app-shell");
      setHasDashboard(Boolean(shell));
      const activeBtn = document.querySelector<HTMLButtonElement>(".sidebar .nav-button.is-active");
      const label = activeBtn?.getAttribute("aria-label") || activeBtn?.getAttribute("title") || "";
      if (label) setActiveTitle(label);
      const weatherSpan = document.querySelector<HTMLElement>(".utility-weather span");
      const wText = weatherSpan?.textContent?.trim() || "";
      if (wText) setWeatherText(wText);
    };

    syncDom();
    const mo = new MutationObserver(syncDom);
    mo.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class", "aria-current"],
    });

    // Auto-close phone drawer when user taps any sidebar item or account card or preferences button
    const onDocClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest(".sidebar .nav-button, .sidebar .account-card, .sidebar .sidebar-preferences button")) {
        setDrawerOpen(false);
      }
    };
    document.addEventListener("click", onDocClick, true);

    return () => {
      mo.disconnect();
      document.removeEventListener("click", onDocClick, true);
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("android-drawer-open", drawerOpen);
    return () => {
      document.documentElement.classList.remove("android-drawer-open");
    };
  }, [drawerOpen]);

  // Wire Android hardware back button smoothly
  useEffect(() => {
    window.__handleAndroidBack = () => {
      // 1. Close open drawer first
      if (document.documentElement.classList.contains("android-drawer-open")) {
        setDrawerOpen(false);
        return true;
      }
      // 2. Close any open native <dialog open> (e.g. Preferences modal)
      const openDialog = document.querySelector<HTMLDialogElement>("dialog[open]");
      if (openDialog) {
        openDialog.close();
        return true;
      }
      // 2.5 If phone portrait Mailbox reader is open, step back to mail list first
      const mailBackBtn = document.querySelector<HTMLButtonElement>(".mailbox-mobile-back");
      if (mailBackBtn && mailBackBtn.offsetParent !== null) {
        mailBackBtn.click();
        return true;
      }
      // 3. Close topmost open modal overlay (Mailbox, Account Center, Resource Detail, Release Editor, Lightbox, etc.)
      const closeButtons = Array.from(
        document.querySelectorAll<HTMLButtonElement>('button[aria-label^="关闭"]'),
      ).filter((btn) => btn.offsetParent !== null);
      if (closeButtons.length > 0) {
        closeButtons[closeButtons.length - 1].click();
        return true;
      }
      // 4. If not on Overview, return to Overview tab
      const overviewBtn = document.querySelector<HTMLButtonElement>(".sidebar .nav-button[aria-label='工作台'], .sidebar .nav-button[aria-label='收益概览']");
      if (overviewBtn && !overviewBtn.classList.contains("is-active")) {
        overviewBtn.click();
        return true;
      }
      return false;
    };
  }, []);

  if (!hasDashboard) return null;

  function clickSidebarNav(labels: string[]) {
    for (const label of labels) {
      const btn = document.querySelector<HTMLButtonElement>(
        `.sidebar .nav-button[aria-label="${label}"], .sidebar .nav-button[title="${label}"]`,
      );
      if (btn) {
        btn.click();
        setDrawerOpen(false);
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
    }
  }

  const tabs = [
    { key: "overview", label: "工作台", match: ["工作台", "收益概览", "周期收益"], icon: LayoutGrid },
    { key: "realtime", label: "实时收益", match: ["实时收益"], icon: Clock },
    { key: "analysis", label: "模组分析", match: ["模组分析"], icon: BarChart3 },
    { key: "community", label: "评论反馈", match: ["评论反馈"], icon: MessageSquare },
  ];

  return (
    <>
      {/* Phone drawer toggle button pinned inside utility-bar left slot */}
      <button
        type="button"
        className="android-drawer-trigger"
        aria-label={drawerOpen ? "关闭导航菜单" : "打开导航菜单"}
        onClick={() => setDrawerOpen((v) => !v)}
      >
        {drawerOpen ? <X size={19} aria-hidden="true" /> : <Menu size={19} aria-hidden="true" />}
      </button>

      {/* Live location & weather chip pinned cleanly inside open phone drawer top bar */}
      {drawerOpen && weatherText ? (
        <div className="android-drawer-weather" title={weatherText}>
          <MapPin size={13} aria-hidden="true" />
          <span>{weatherText}</span>
        </div>
      ) : null}

      {/* Dim backdrop when phone sidebar drawer is open */}
      {drawerOpen ? (
        <div
          className="android-drawer-backdrop"
          aria-hidden="true"
          onClick={() => setDrawerOpen(false)}
        />
      ) : null}

      {/* Sleek mobile bottom navigation bar (Phone < 768px only) */}
      <nav className="android-mobile-bottom-nav" aria-label="移动端快捷导航">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = !drawerOpen && tab.match.includes(activeTitle);
          return (
            <button
              key={tab.key}
              type="button"
              className={isActive ? "is-active" : ""}
              onClick={() => clickSidebarNav(tab.match)}
            >
              <Icon size={19} aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          className={drawerOpen ? "is-active" : ""}
          onClick={() => setDrawerOpen((v) => !v)}
        >
          <Menu size={19} aria-hidden="true" />
          <span>全部</span>
        </button>
      </nav>
    </>
  );
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <>
      <Home />
      <AndroidMobileNavOverlay />
    </>,
  );
}
