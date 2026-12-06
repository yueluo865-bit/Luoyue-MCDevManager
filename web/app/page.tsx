"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { AuthGate } from "./components/auth-gate";
import { Dashboard } from "./components/dashboard";
import {
  resolveClientIncludeLobbyStats,
  useFestivalDecor,
  useIncludeLobbyStats,
} from "./income-settings";
import { getFestivalThemeMeta, saveFestivalDecor } from "../lib/festival-decor";
import {
  extractSavedAccountMeta,
  type SavedAccountSummary,
} from "../lib/saved-accounts";

const FestivalOverlay = lazy(() =>
  import("./components/festival-overlay").then((m) => ({ default: m.FestivalOverlay })),
);
import { INCLUDE_LOBBY_STATS_KEY } from "../lib/income-display";
import { getShanghaiToday, getShanghaiYesterday } from "./mcdev/formatters";
import { loadRealtimePdfFonts } from "./mcdev/pdf-export";
import {
  LOCAL_SESSION_HINT_KEY,
  type PeriodProfitPayload,
  type RealtimePayload,
  type SessionUser,
  type SyncPayload,
} from "./mcdev/types";

const LEGACY_SNAPSHOT_KEY = "luoyue_mcdev_snapshot_v1";
const DASHBOARD_SESSION_CACHE_KEY = "luoyue_mcdev_session_v2";
const DASHBOARD_SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type CachedSessionProfile = {
  savedAt: number;
  sessionUser: SessionUser;
};

function readCachedSessionProfile(): CachedSessionProfile | null {
  try {
    // Purge legacy financial snapshot cache so refreshing never flashes previous amounts.
    window.localStorage.removeItem(LEGACY_SNAPSHOT_KEY);
    const raw = window.localStorage.getItem(DASHBOARD_SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedSessionProfile> | null;
    if (!parsed || typeof parsed.savedAt !== "number" || !parsed.sessionUser) return null;
    if (Date.now() - parsed.savedAt > DASHBOARD_SESSION_MAX_AGE_MS) return null;
    return {
      savedAt: parsed.savedAt,
      sessionUser: parsed.sessionUser,
    };
  } catch {
    return null;
  }
}

function writeCachedSessionProfile(sessionUser: SessionUser) {
  try {
    window.localStorage.setItem(
      DASHBOARD_SESSION_CACHE_KEY,
      JSON.stringify({ savedAt: Date.now(), sessionUser }),
    );
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

function clearCachedSessionProfile() {
  try {
    window.localStorage.removeItem(LEGACY_SNAPSHOT_KEY);
    window.localStorage.removeItem(DASHBOARD_SESSION_CACHE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export default function Home() {
  const [cookieValue, setCookieValue] = useState("");
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
  const [guestToolsMode, setGuestToolsMode] = useState(false);
  const festivalDecor = useFestivalDecor();
  const festivalMeta = getFestivalThemeMeta(festivalDecor.theme);
  const [includeLobby, setIncludeLobby] = useIncludeLobbyStats();
  const includeLobbyRef = useRef(includeLobby);
  includeLobbyRef.current = includeLobby;
  const [syncData, setSyncData] = useState<SyncPayload | null>(null);
  const [realtimeData, setRealtimeData] = useState<RealtimePayload | null>(null);
  const [todayRealtimeData, setTodayRealtimeData] = useState<RealtimePayload | null>(null);
  const [yesterdayRealtimeData, setYesterdayRealtimeData] = useState<RealtimePayload | null>(null);
  const [periodProfitData, setPeriodProfitData] = useState<PeriodProfitPayload | null>(null);
  const [realtimeDay, setRealtimeDay] = useState(getShanghaiToday);
  const [error, setError] = useState("");
  const [authNotice, setAuthNotice] = useState("");
  const [recentError, setRecentError] = useState("");
  const [savedAccounts, setSavedAccounts] = useState<SavedAccountSummary[]>([]);
  const [switchingAccountId, setSwitchingAccountId] = useState<string | null>(null);
  const [removingAccountId, setRemovingAccountId] = useState<string | null>(null);
  const [accountEpoch, setAccountEpoch] = useState(0);
  const [isBusy, setIsBusy] = useState(false);
  const [isOfficialBusy, setIsOfficialBusy] = useState(false);
  const [isReadingCookie, setIsReadingCookie] = useState(false);
  const [officialSupported, setOfficialSupported] = useState(true);
  const [officialSupportReason, setOfficialSupportReason] = useState("");
  const [isSyncing, setIsSyncing] = useState(false);
  const [isCommunitySyncing, setIsCommunitySyncing] = useState(false);
  const [isRealtimeSyncing, setIsRealtimeSyncing] = useState(false);
  const [isPeriodProfitSyncing, setIsPeriodProfitSyncing] = useState(false);
  const realtimeInflightRef = useRef(new Map<string, Promise<RealtimePayload>>());
  const periodLoadedWithLobbyRef = useRef<boolean | null>(null);
  const realtimeLoadedWithLobbyRef = useRef<boolean | null>(null);
  const officialAbortRef = useRef<AbortController | null>(null);

  async function refreshSavedAccounts() {
    try {
      const res = await fetch("/api/session/accounts", {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!res.ok) return;
      const payload = (await res.json().catch(() => null)) as
        | { ok?: boolean; accounts?: SavedAccountSummary[] }
        | null;
      if (payload?.ok && Array.isArray(payload.accounts)) {
        setSavedAccounts(payload.accounts);
      }
    } catch {
      // Non-fatal: history stays optional if unavailable
    }
  }

  useEffect(() => {
    void refreshSavedAccounts();
  }, [sessionUser]);

  useEffect(() => {
    if (sessionUser) return;
    let cancelled = false;
    fetch("/api/session/official-login", { cache: "no-store", credentials: "same-origin" })
      .then((res) => res.json())
      .then((payload: { supported?: boolean; reason?: string; error?: string }) => {
        if (cancelled) return;
        const supported = Boolean(payload?.supported);
        setOfficialSupported(supported);
        setOfficialSupportReason(payload?.reason || payload?.error || "");
      })
      .catch(() => {
        if (cancelled) return;
        setOfficialSupported(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionUser]);

  useEffect(() => {
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === "function") {
      const id = win.requestIdleCallback(() => {
        void loadRealtimePdfFonts();
      }, { timeout: 2000 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(() => {
      void loadRealtimePdfFonts();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!sessionUser) return;
    writeCachedSessionProfile(sessionUser);
  }, [sessionUser]);

  useEffect(() => {
    let cancelled = false;

    async function restoreSession() {
      const hadSavedSession = window.localStorage.getItem(LOCAL_SESSION_HINT_KEY) === "1";
      const cachedProfile = hadSavedSession ? readCachedSessionProfile() : null;

      if (cachedProfile) {
        // Hydrate only the account profile shell (never previous financial amounts)
        // so the dashboard renders instantly without a login flash while fresh numbers load.
        const initialIncludeLobby = resolveClientIncludeLobbyStats(window.localStorage);
        includeLobbyRef.current = initialIncludeLobby;
        setIncludeLobby(initialIncludeLobby);
        setSessionUser(cachedProfile.sessionUser);
        syncInitialData(realtimeDay);
        // Silently touch /api/session/me once so upgraded sessions are recorded into account history.
        void fetch("/api/session/me", { cache: "no-store", credentials: "same-origin" })
          .then((res) => {
            if (!cancelled && res.ok) void refreshSavedAccounts();
          })
          .catch(() => {});
        return;
      }

      try {
        const response = await fetch("/api/session/me", {
          cache: "no-store",
          credentials: "same-origin",
        });
        const payload = (await response.json().catch(() => null)) as
          | { user?: SessionUser; error?: string }
          | null;
        if (!response.ok) {
          if (!cancelled && hadSavedSession) {
            clearCachedSessionProfile();
            setError(payload?.error ? `本机登录态没有恢复：${payload.error}` : "本机登录态没有恢复，请重新粘贴 Cookie。");
          }
          return;
        }
        if (cancelled || !payload?.user) return;
        const initialIncludeLobby = resolveClientIncludeLobbyStats(window.localStorage);
        includeLobbyRef.current = initialIncludeLobby;
        setIncludeLobby(initialIncludeLobby);
        setSessionUser(payload.user);
        window.localStorage.setItem(LOCAL_SESSION_HINT_KEY, "1");
        syncInitialData(realtimeDay);
      } catch (restoreError) {
        if (!cancelled) {
          setSessionUser(null);
          if (hadSavedSession) {
            setError(
              restoreError instanceof Error
                ? `本机登录态恢复失败：${restoreError.message}`
                : "本机登录态恢复失败，请刷新后重试。",
            );
          }
        }
      }
    }

    void restoreSession();

    return () => {
      cancelled = true;
    };
  }, []);

  function handleExpiredSession(message: string) {
    clearCachedSessionProfile();
    realtimeInflightRef.current.clear();
    setSessionUser(null);
    setSyncData(null);
    setRealtimeData(null);
    setTodayRealtimeData(null);
    setYesterdayRealtimeData(null);
    setPeriodProfitData(null);
    setError(message);
  }

  function syncInitialData(selectedDay: string) {
    const today = getShanghaiToday();
    const lobbyEnabled = includeLobbyRef.current;
    const tasks: Promise<unknown>[] = [
      syncDashboard({ scope: "core" }),
      syncRealtimeIncome(selectedDay, false, lobbyEnabled),
      syncPeriodProfit(false, lobbyEnabled),
    ];
    if (lobbyEnabled) {
      tasks.push(syncYesterdayRealtimeIncome());
    } else {
      setYesterdayRealtimeData(null);
    }
    if (selectedDay !== today) {
      tasks.push(syncTodayRealtimeIncome(true));
    }
    void Promise.allSettled(tasks);
  }

  async function syncDashboard(options?: { startDate?: string; endDate?: string; scope?: "core" | "community" | "all" }) {
    const isCommunityScope = options?.scope === "community";
    if (isCommunityScope) {
      setIsCommunitySyncing(true);
    } else {
      setIsSyncing(true);
    }
    setError("");
    try {
      const query = new URLSearchParams();
      if (options?.scope && options.scope !== "all") query.set("scope", options.scope);
      if (options?.startDate) query.set("communityStartDate", options.startDate);
      if (options?.endDate) query.set("communityEndDate", options.endDate);
      const queryText = query.toString();
      const response = await fetch(`/api/mcdev/sync${queryText ? `?${queryText}` : ""}`, {
        cache: "no-store",
      });
      const payload = (await response.json()) as SyncPayload & { error?: string };
      if (response.status === 401) {
        handleExpiredSession(payload.error ?? "登录态已过期，请重新登录");
        return;
      }
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error ?? "同步真实数据失败");
      }
      setSyncData((previous) =>
        previous && options?.scope && options.scope !== "all"
          ? {
              ...previous,
              ...payload,
              settlement: payload.settlement ?? previous.settlement,
              communityRange: payload.communityRange ?? previous.communityRange,
              endpoints: {
                ...previous.endpoints,
                ...payload.endpoints,
              },
            }
          : payload,
      );
      const latestUser = payload.endpoints.user?.data;
      if (latestUser && typeof latestUser === "object" && "data" in latestUser) {
        const userRecord = (latestUser as { data?: SessionUser }).data;
        if (userRecord && typeof userRecord === "object") {
          setSessionUser(userRecord);
        }
      }
    } catch (syncError) {
      setError(syncError instanceof Error ? syncError.message : "同步真实数据失败");
    } finally {
      if (isCommunityScope) {
        setIsCommunitySyncing(false);
      } else {
        setIsSyncing(false);
      }
    }
  }

  async function fetchRealtimeIncome(
    day: string,
    {
      lobbyOnly = false,
      fresh = false,
      lobbyEnabled = includeLobby,
    }: { lobbyOnly?: boolean; fresh?: boolean; lobbyEnabled?: boolean } = {},
  ) {
    const key = `${day}|${lobbyOnly ? "lobby" : lobbyEnabled ? "all" : "official"}|${fresh ? "fresh" : "std"}`;
    const existing = realtimeInflightRef.current.get(key);
    if (existing) return existing;

    const query = new URLSearchParams({ day });
    if (lobbyOnly) query.set("lobbyOnly", "1");
    else if (!lobbyEnabled) query.set("includeLobby", "0");
    if (fresh) query.set("fresh", "1");

    const request = (async () => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const response = await fetch(`/api/mcdev/realtime-income?${query.toString()}`, {
          cache: "no-store",
        });
        const payload = (await response.json()) as RealtimePayload & { error?: string };
        if (response.ok && payload.ok) {
          return payload;
        }
        if (response.status === 502 && attempt === 0) {
          await new Promise((resolve) => window.setTimeout(resolve, 800));
          continue;
        }
        throw new Error(payload.error ?? "同步实时收益失败");
      }
      throw new Error("同步实时收益失败");
    })().finally(() => {
      if (realtimeInflightRef.current.get(key) === request) {
        realtimeInflightRef.current.delete(key);
      }
    });

    realtimeInflightRef.current.set(key, request);
    return request;
  }

  async function syncRealtimeIncome(targetDay = realtimeDay, fresh = false, lobbyEnabled = includeLobbyRef.current) {
    setIsRealtimeSyncing(true);
    setError("");
    try {
      const payload = await fetchRealtimeIncome(targetDay, { fresh, lobbyEnabled });
      realtimeLoadedWithLobbyRef.current = lobbyEnabled;
      setRealtimeData(payload);
      if (payload.checkDay === getShanghaiToday()) {
        setTodayRealtimeData(payload);
      }
    } catch (incomeError) {
      setError(incomeError instanceof Error ? incomeError.message : "同步实时收益失败");
    } finally {
      setIsRealtimeSyncing(false);
    }
  }

  async function syncTodayRealtimeIncome(fresh = false, lobbyEnabled = includeLobbyRef.current) {
    try {
      const payload = await fetchRealtimeIncome(getShanghaiToday(), { fresh, lobbyEnabled });
      realtimeLoadedWithLobbyRef.current = lobbyEnabled;
      setTodayRealtimeData(payload);
      if (realtimeDay === payload.checkDay) {
        setRealtimeData(payload);
      }
    } catch {
      // Preserve last known value if background refresh fails.
    }
  }

  async function syncYesterdayRealtimeIncome() {
    try {
      const payload = await fetchRealtimeIncome(getShanghaiYesterday(), { lobbyOnly: true });
      setYesterdayRealtimeData(payload);
    } catch {
      // Preserve last known value if background refresh fails.
    }
  }

  async function syncPeriodProfit(fresh = false, lobbyEnabled = includeLobbyRef.current) {
    setIsPeriodProfitSyncing(true);
    setError("");
    try {
      const query = new URLSearchParams();
      if (fresh) query.set("fresh", "1");
      if (!lobbyEnabled) query.set("includeLobby", "0");
      const qs = query.toString();
      let payload: (PeriodProfitPayload & { error?: string }) | null = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const response = await fetch(`/api/mcdev/period-profit${qs ? `?${qs}` : ""}`, {
          cache: "no-store",
        });
        const parsed = (await response.json()) as PeriodProfitPayload & { error?: string };
        if (response.ok && parsed.ok) {
          payload = parsed;
          break;
        }
        if (response.status === 502 && attempt === 0) {
          await new Promise((resolve) => window.setTimeout(resolve, 800));
          continue;
        }
        throw new Error(parsed.error ?? "同步周期现金收益失败");
      }
      if (!payload) {
        throw new Error("同步周期现金收益失败");
      }
      periodLoadedWithLobbyRef.current = lobbyEnabled;
      setPeriodProfitData(payload);
    } catch (profitError) {
      setError(profitError instanceof Error ? profitError.message : "同步周期现金收益失败");
    } finally {
      setIsPeriodProfitSyncing(false);
    }
  }

  function handleIncludeLobbyChange(nextIncludeLobby: boolean) {
    includeLobbyRef.current = nextIncludeLobby;
    setIncludeLobby(nextIncludeLobby);
    if (!sessionUser) return;

    if (!nextIncludeLobby) {
      // Closing lobby stats strips lobby modules client-side immediately with zero upstream wait.
      // Only fetch if we don't yet have valid official data loaded.
      const tasks: Promise<unknown>[] = [];
      if (!periodProfitData || !periodProfitData.periods?.some((p) => p.totals.flowDiamonds > 0)) {
        tasks.push(syncPeriodProfit(false, false));
      }
      if (!realtimeData) {
        tasks.push(syncRealtimeIncome(realtimeDay, false, false));
      }
      if (tasks.length) void Promise.allSettled(tasks);
      return;
    }

    // Turning lobby ON: only refetch data sets that were fetched without lobby.
    const today = getShanghaiToday();
    const tasks: Promise<unknown>[] = [];
    if (!yesterdayRealtimeData) {
      tasks.push(syncYesterdayRealtimeIncome());
    }
    if (realtimeLoadedWithLobbyRef.current !== true || !realtimeData) {
      tasks.push(syncRealtimeIncome(realtimeDay, true, true));
      if (realtimeDay !== today) {
        tasks.push(syncTodayRealtimeIncome(true, true));
      }
    }
    if (periodLoadedWithLobbyRef.current !== true || !periodProfitData) {
      tasks.push(syncPeriodProfit(true, true));
    }
    if (tasks.length) void Promise.allSettled(tasks);
  }

  async function finalizeAuthenticatedSession(signal?: AbortSignal) {
    const sessionResponse = await fetch("/api/session/me", {
      cache: "no-store",
      credentials: "same-origin",
      signal,
    });
    const sessionPayload = (await sessionResponse.json().catch(() => null)) as
      | { ok?: boolean; user?: SessionUser; error?: string }
      | null;
    if (!sessionResponse.ok || !sessionPayload?.user) {
      throw new Error(sessionPayload?.error ?? "已通过网易校验，但本地会话写入失败，请重试");
    }

    clearCachedSessionProfile();
    // Fresh logins default to excluding lobby stats unless the user already configured it.
    try {
      if (window.localStorage.getItem(INCLUDE_LOBBY_STATS_KEY) === null) {
        window.localStorage.setItem(INCLUDE_LOBBY_STATS_KEY, "0");
      }
    } catch {}
    const nextIncludeLobby = resolveClientIncludeLobbyStats(window.localStorage);
    includeLobbyRef.current = nextIncludeLobby;
    setIncludeLobby(nextIncludeLobby);
    setSessionUser(sessionPayload.user);
    setGuestToolsMode(false);
    window.localStorage.setItem(LOCAL_SESSION_HINT_KEY, "1");
    setCookieValue("");
    setAuthNotice("");
    setRecentError("");
    setError("");
    realtimeInflightRef.current.clear();
    periodLoadedWithLobbyRef.current = null;
    realtimeLoadedWithLobbyRef.current = null;
    setSyncData(null);
    setRealtimeData(null);
    setTodayRealtimeData(null);
    setYesterdayRealtimeData(null);
    setPeriodProfitData(null);
    setAccountEpoch((prev) => prev + 1);
    void refreshSavedAccounts();
    syncInitialData(realtimeDay);
  }

  async function switchSavedAccount(
    account: SavedAccountSummary,
  ): Promise<{ ok: boolean; error?: string }> {
    setError("");
    setAuthNotice("");
    setRecentError("");
    setSwitchingAccountId(account.id);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 25_000);
    try {
      const res = await fetch("/api/session/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "switch", id: account.id }),
        cache: "no-store",
        credentials: "same-origin",
        signal: controller.signal,
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        user?: SessionUser;
        accounts?: SavedAccountSummary[];
        code?: string;
        error?: string;
      };
      if (Array.isArray(payload.accounts)) {
        setSavedAccounts(payload.accounts);
      }
      if (!res.ok || !payload.ok || !payload.user) {
        const msg =
          payload.error ||
          (res.status === 401
            ? `账号「${account.nickname}」的登录态已过期，请重新登录`
            : `切换账号「${account.nickname}」失败`);
        setRecentError(msg);
        return { ok: false, error: msg };
      }
      await finalizeAuthenticatedSession(controller.signal);
      return { ok: true };
    } catch (switchErr) {
      const msg =
        switchErr instanceof Error && switchErr.name === "AbortError"
          ? "切换账号超时，请确认网络正常后重试"
          : switchErr instanceof Error
            ? switchErr.message
            : "切换账号失败";
      setRecentError(msg);
      return { ok: false, error: msg };
    } finally {
      window.clearTimeout(timeout);
      setSwitchingAccountId(null);
    }
  }

  async function removeSavedAccount(account: SavedAccountSummary) {
    setRecentError("");
    setRemovingAccountId(account.id);
    try {
      const res = await fetch(
        `/api/session/accounts?id=${encodeURIComponent(account.id)}`,
        {
          method: "DELETE",
          cache: "no-store",
          credentials: "same-origin",
        },
      );
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        accounts?: SavedAccountSummary[];
        error?: string;
      };
      if (res.ok && payload.ok && Array.isArray(payload.accounts)) {
        setSavedAccounts(payload.accounts);
      } else if (payload.error) {
        setRecentError(payload.error);
      }
    } catch {
      setRecentError("移除历史账号失败，请重试");
    } finally {
      setRemovingAccountId(null);
    }
  }

  async function clearAllSavedAccounts() {
    setRecentError("");
    try {
      const res = await fetch("/api/session/accounts?all=1", {
        method: "DELETE",
        cache: "no-store",
        credentials: "same-origin",
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        accounts?: SavedAccountSummary[];
        error?: string;
      };
      if (res.ok && payload.ok) {
        setSavedAccounts(Array.isArray(payload.accounts) ? payload.accounts : []);
      } else if (payload.error) {
        setRecentError(payload.error);
      }
    } catch {
      setRecentError("清空历史账号失败，请重试");
    }
  }

  async function submitLogin() {
    setError("");
    setAuthNotice("");

    if (!cookieValue.trim()) {
      setError("请粘贴自己的 NTES_SESS 或完整 Cookie。");
      return;
    }

    setIsBusy(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await fetch("/api/session/cookie", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cookie: cookieValue }),
        cache: "no-store",
        credentials: "same-origin",
        signal: controller.signal,
      });
      let payload: {
        ok?: boolean;
        user?: SessionUser;
        error?: string;
      };
      try {
        payload = (await response.json()) as {
          ok?: boolean;
          user?: SessionUser;
          error?: string;
        };
      } catch {
        throw new Error(`登录接口没有返回 JSON，HTTP ${response.status}`);
      }

      if (!response.ok || !payload.ok || !payload.user) {
        throw new Error(payload.error ?? "登录校验失败");
      }

      await finalizeAuthenticatedSession(controller.signal);
    } catch (loginError) {
      setError(
        loginError instanceof Error && loginError.name === "AbortError"
          ? "登录校验超时，请确认网络正常后重试"
          : loginError instanceof Error
            ? loginError.message
            : "登录失败",
      );
    } finally {
      window.clearTimeout(timeout);
      setIsBusy(false);
    }
  }

  function cancelOfficialLogin() {
    officialAbortRef.current?.abort();
    officialAbortRef.current = null;
    void fetch("/api/session/official-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "cancel" }),
      credentials: "same-origin",
    }).catch(() => {});
  }

  async function runOfficialLoginAction(action: "login" | "quick_login", fresh = true) {
    setError("");
    setAuthNotice("");
    setIsOfficialBusy(true);
    const controller = new AbortController();
    officialAbortRef.current = controller;
    try {
      const response = await fetch("/api/session/official-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, fresh }),
        cache: "no-store",
        credentials: "same-origin",
        signal: controller.signal,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        user?: SessionUser;
        cancelled?: boolean;
        error?: string;
      };
      if (payload.cancelled) {
        setAuthNotice(payload.error || "已取消官方窗口登录。");
        return;
      }
      if (!response.ok || !payload.ok || !payload.user) {
        throw new Error(payload.error || "官方窗口登录失败");
      }
      await finalizeAuthenticatedSession(controller.signal);
    } catch (loginError) {
      if (loginError instanceof Error && loginError.name === "AbortError") {
        setAuthNotice("已取消等待官方登录窗口。");
      } else {
        setError(loginError instanceof Error ? loginError.message : "官方窗口登录失败");
      }
    } finally {
      if (officialAbortRef.current === controller) {
        officialAbortRef.current = null;
      }
      setIsOfficialBusy(false);
    }
  }

  async function readOfficialCookie() {
    setError("");
    setAuthNotice("");
    setIsReadingCookie(true);
    const controller = new AbortController();
    officialAbortRef.current = controller;
    try {
      const response = await fetch("/api/session/official-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "read_cookie", openIfNeeded: true }),
        cache: "no-store",
        credentials: "same-origin",
        signal: controller.signal,
      });
      const payload = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        cookie?: string;
        user?: SessionUser;
        source?: string;
        cancelled?: boolean;
        error?: string;
      };
      if (payload.cancelled) {
        setAuthNotice(payload.error || "已取消读取官方平台 Cookie。");
        return;
      }
      if (!response.ok || !payload.ok || !payload.cookie) {
        throw new Error(payload.error || "读取官方平台 Cookie 失败");
      }
      setCookieValue(payload.cookie);
      const userObj = (payload.user && typeof payload.user === "object"
        ? (payload.user as Record<string, unknown>)
        : {}) as Record<string, unknown>;
      const nick = String(userObj.nickname || userObj.username || userObj.urs || "").trim();
      setAuthNotice(
        nick
          ? `已一键读取官方平台 Cookie（开发者：${nick}），点击下方“登录并同步我的数据”即可进入。`
          : "已一键读取官方平台 Cookie，点击下方“登录并同步我的数据”即可进入。",
      );
    } catch (readError) {
      if (readError instanceof Error && readError.name === "AbortError") {
        setAuthNotice("已取消读取官方平台 Cookie。");
      } else {
        setError(readError instanceof Error ? readError.message : "读取官方平台 Cookie 失败");
      }
    } finally {
      if (officialAbortRef.current === controller) {
        officialAbortRef.current = null;
      }
      setIsReadingCookie(false);
    }
  }

  async function logout() {
    await fetch("/api/session/logout", { method: "POST", credentials: "same-origin" });
    clearCachedSessionProfile();
    realtimeInflightRef.current.clear();
    periodLoadedWithLobbyRef.current = null;
    realtimeLoadedWithLobbyRef.current = null;
    setSessionUser(null);
    setSyncData(null);
    setRealtimeData(null);
    setTodayRealtimeData(null);
    setYesterdayRealtimeData(null);
    setPeriodProfitData(null);
    setError("");
    setAuthNotice("");
    setRecentError("");
    window.localStorage.removeItem(LOCAL_SESSION_HINT_KEY);
    void refreshSavedAccounts();
  }

  const festivalLayer = festivalDecor.enabled ? (
    <Suspense fallback={null}>
      <FestivalOverlay settings={festivalDecor} />
    </Suspense>
  ) : null;

  if (!sessionUser && !guestToolsMode) {
    return (
      <>
        {festivalLayer}
        <AuthGate
          cookieValue={cookieValue}
          error={error}
          notice={authNotice}
          recentError={recentError}
          isBusy={isBusy}
          isOfficialBusy={isOfficialBusy}
          isReadingCookie={isReadingCookie}
          officialSupported={officialSupported}
          officialSupportReason={officialSupportReason}
          savedAccounts={savedAccounts}
          switchingAccountId={switchingAccountId}
          removingAccountId={removingAccountId}
          festivalEnabled={festivalDecor.enabled}
          festivalShortName={festivalMeta.shortName}
          festivalName={festivalMeta.name}
          onToggleFestival={() =>
            saveFestivalDecor({ ...festivalDecor, enabled: !festivalDecor.enabled })
          }
          onCookieValueChange={(val) => {
            setCookieValue(val);
            if (authNotice) setAuthNotice("");
            if (recentError) setRecentError("");
          }}
          onSubmit={submitLogin}
          onOfficialLogin={({ fresh }) => {
            setRecentError("");
            void runOfficialLoginAction("login", fresh);
          }}
          onQuickOfficialLogin={() => {
            setRecentError("");
            void runOfficialLoginAction("quick_login", false);
          }}
          onReadOfficialCookie={() => {
            setRecentError("");
            void readOfficialCookie();
          }}
          onCancelOfficial={cancelOfficialLogin}
          onSwitchSavedAccount={(account) => void switchSavedAccount(account)}
          onRemoveSavedAccount={(account) => void removeSavedAccount(account)}
          onClearSavedAccounts={() => void clearAllSavedAccounts()}
          onEnterGuestTools={() => {
            setError("");
            setAuthNotice("");
            setRecentError("");
            setGuestToolsMode(true);
          }}
        />
      </>
    );
  }

  const activeAccountKey = sessionUser
    ? `${extractSavedAccountMeta(sessionUser).id}-${accountEpoch}`
    : "guest";

  return (
    <>
      {festivalLayer}
      <Dashboard
        key={activeAccountKey}
        guestToolsOnly={!sessionUser && guestToolsMode}
        error={error}
        includeLobby={includeLobby}
        isRealtimeSyncing={isRealtimeSyncing}
        isPeriodProfitSyncing={isPeriodProfitSyncing}
        isCommunitySyncing={isCommunitySyncing}
        isSyncing={isSyncing}
        periodProfitData={periodProfitData}
        realtimeData={realtimeData}
        todayRealtimeData={todayRealtimeData}
        yesterdayRealtimeData={yesterdayRealtimeData}
        realtimeDay={realtimeDay}
        sessionUser={sessionUser ?? { nickname: "本地工具模式" }}
        syncData={syncData}
        savedAccounts={savedAccounts}
        switchingAccountId={switchingAccountId}
        onSwitchSavedAccount={switchSavedAccount}
        onRemoveSavedAccount={removeSavedAccount}
        onIncludeLobbyChange={handleIncludeLobbyChange}
        onLogout={() => {
          if (!sessionUser && guestToolsMode) {
            setGuestToolsMode(false);
            setError("");
            setAuthNotice("");
            return;
          }
          void logout();
        }}
        onRealtimeDayChange={setRealtimeDay}
        onSyncPeriodProfit={() => syncPeriodProfit(true, includeLobby)}
        onSync={syncDashboard}
        onSyncRealtime={() => syncRealtimeIncome(realtimeDay, true, includeLobby)}
        onSyncTodayRealtime={() => syncTodayRealtimeIncome(true, includeLobby)}
      />
    </>
  );
}
