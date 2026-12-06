"use client";

import { lazy, memo, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  ArrowUpRight,
  BadgeCheck,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Clock3,
  Coins,
  Download,
  FileText,
  History,
  Inbox,
  LayoutDashboard,
  LogIn,
  LogOut,
  Mail,
  MapPin,
  MessageSquareReply,
  PackageCheck,
  PackagePlus,
  RefreshCw,
  Rocket,
  Search,
  ShoppingBag,
  Star,
  Trophy,
  Type,
  UsersRound,
  WalletCards,
  Wrench,
} from "lucide-react";
import IncomeSettings, { useIncomeDisplayRatio } from "../income-settings";
import {
  applyIncomeDisplayRatio,
  applyPeriodLobbyRatio,
  displayCash,
  filterPeriodWithoutLobby,
  filterRealtimeWithoutLobby,
} from "../../lib/income-display";
import {
  DIAMOND_TO_CASH_RATE,
  overviewKeys,
  settlementFormula,
  type HistoricalPeriodOption,
  type PeriodProfitPayload,
  type PeriodProfitPeriod,
  type RealtimePayload,
  type SessionUser,
  type SidebarWeather,
  type SyncPayload,
} from "../mcdev/types";
import {
  asRecord,
  extractData,
  formatExportMoney,
  formatFullShanghaiTime,
  formatMaybeMoney,
  formatMaybeNumber,
  formatMoney,
  formatNumber,
  formatStatisticsDays,
  formatWeatherSummary,
  getAvatarUrl,
  getDeveloperLevelDisplay,
  getListItems,
  getRealtimeItemKey,
  getShanghaiToday,
  getWeatherLabel,
  hasNumberValue,
  readNumber,
  readString,
} from "../mcdev/formatters";
import { downloadExcelTable, type ExcelCell, type ExcelColumn } from "../mcdev/excel-export";
import { downloadPeriodProfitPdf, downloadRealtimeIncomePdf } from "../mcdev/pdf-export";
import { CommunityPanel } from "./community-panel";
import type { SelfTestUploadHandoff } from "../../lib/mcdev-release-types";
import type { SelfTestBuildResult } from "../../lib/selftest-types";
import type { SavedAccountSummary } from "../../lib/saved-accounts";

const AccountCenterModal = lazy(() => import("./account-center-modal").then((m) => ({ default: m.AccountCenterModal })));
const ChunkerPanel = lazy(() => import("./chunker-panel").then((m) => ({ default: m.ChunkerPanel })));
const Cube3DTextPanel = lazy(() => import("./cube-3d-text-panel").then((m) => ({ default: m.Cube3DTextPanel })));
const MediaStudioPanel = lazy(() => import("./media-studio-panel").then((m) => ({ default: m.MediaStudioPanel })));
const LobbyGoodsPanel = lazy(() => import("./lobby-goods-panel").then((m) => ({ default: m.LobbyGoodsPanel })));
const MailboxModal = lazy(() => import("./mailbox-modal").then((m) => ({ default: m.MailboxModal })));
const ReleasePanel = lazy(() => import("./release-panel").then((m) => ({ default: m.ReleasePanel })));
const SelfTestPanel = lazy(() => import("./selftest-panel").then((m) => ({ default: m.SelfTestPanel })));
const SquareRankPanel = lazy(() => import("./square-rank-panel").then((m) => ({ default: m.SquareRankPanel })));
const WorkActivityPanel = lazy(() => import("./work-activity-panel").then((m) => ({ default: m.WorkActivityPanel })));
import {
  CompositionBar,
  DataRow,
  EditablePlatformName,
  LiquidGlassEffects,
  MetricCard,
  MiscGroupCard,
  Panel,
  StatusBadge,
  TrendBadge,
} from "./dashboard-widgets";
import { ModuleAnalysisPanel } from "./module-analysis-panel";
const LiveUtilityClock = memo(function LiveUtilityClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div className="utility-time">
      <Clock3 size={16} aria-hidden="true" />
      <time dateTime={now?.toISOString()}>{now ? formatFullShanghaiTime(now) : "--"}</time>
    </div>
  );
});

export function Dashboard({
  guestToolsOnly = false,
  sessionUser,
  includeLobby,
  syncData,
  savedAccounts = [],
  switchingAccountId = null,
  onSwitchSavedAccount,
  onRemoveSavedAccount,
  realtimeData: rawRealtimeData,
  todayRealtimeData: rawTodayRealtimeData,
  yesterdayRealtimeData: rawYesterdayRealtimeData,
  periodProfitData: rawPeriodProfitData,
  error,
  isSyncing,
  isCommunitySyncing,
  isRealtimeSyncing,
  isPeriodProfitSyncing,
  realtimeDay,
  onIncludeLobbyChange,
  onSync,
  onSyncRealtime,
  onSyncTodayRealtime,
  onSyncPeriodProfit,
  onRealtimeDayChange,
  onLogout,
}: {
  guestToolsOnly?: boolean;
  sessionUser: SessionUser;
  includeLobby: boolean;
  syncData: SyncPayload | null;
  savedAccounts?: SavedAccountSummary[];
  switchingAccountId?: string | null;
  onSwitchSavedAccount?: (account: SavedAccountSummary) => Promise<{ ok: boolean; error?: string }>;
  onRemoveSavedAccount?: (account: SavedAccountSummary) => Promise<void>;
  realtimeData: RealtimePayload | null;
  todayRealtimeData: RealtimePayload | null;
  yesterdayRealtimeData: RealtimePayload | null;
  periodProfitData: PeriodProfitPayload | null;
  error: string;
  isSyncing: boolean;
  isCommunitySyncing: boolean;
  isRealtimeSyncing: boolean;
  isPeriodProfitSyncing: boolean;
  realtimeDay: string;
  onIncludeLobbyChange: (includeLobby: boolean) => void;
  onSync: (communityRange?: { startDate?: string; endDate?: string; scope?: "core" | "community" | "all" }) => Promise<void>;
  onSyncRealtime: () => Promise<void>;
  onSyncTodayRealtime: () => Promise<void>;
  onSyncPeriodProfit: () => Promise<void>;
  onRealtimeDayChange: (day: string) => void;
  onLogout: () => void;
}) {
  const [displayRatio, setDisplayRatio] = useIncomeDisplayRatio();
  const ratioRealtimeData = useMemo(
    () => rawRealtimeData ? applyIncomeDisplayRatio(rawRealtimeData, displayRatio) : null,
    [rawRealtimeData, displayRatio],
  );
  const realtimeData = useMemo(
    () => (ratioRealtimeData && !includeLobby ? filterRealtimeWithoutLobby(ratioRealtimeData) : ratioRealtimeData),
    [ratioRealtimeData, includeLobby],
  );
  const ratioTodayRealtimeData = useMemo(
    () => rawTodayRealtimeData ? applyIncomeDisplayRatio(rawTodayRealtimeData, displayRatio) : null,
    [rawTodayRealtimeData, displayRatio],
  );
  const todayRealtimeData = useMemo(
    () =>
      ratioTodayRealtimeData && !includeLobby
        ? filterRealtimeWithoutLobby(ratioTodayRealtimeData)
        : ratioTodayRealtimeData,
    [ratioTodayRealtimeData, includeLobby],
  );
  const yesterdayRealtimeData = useMemo(
    () => (includeLobby ? rawYesterdayRealtimeData : null),
    [rawYesterdayRealtimeData, includeLobby],
  );
  const periodProfitData = useMemo(() => {
    if (!rawPeriodProfitData || includeLobby) return rawPeriodProfitData;
    const filteredTotals =
      rawPeriodProfitData.totals && rawPeriodProfitData.modules
        ? filterPeriodWithoutLobby({
            totals: rawPeriodProfitData.totals,
            modules: rawPeriodProfitData.modules,
          })
        : null;
    return {
      ...rawPeriodProfitData,
      currentMonthLobbyDiamonds: 0,
      currentMonthLobbyIncome: 0,
      lastMonthLobbyDiamonds: 0,
      lastMonthLobbyIncome: 0,
      periods: rawPeriodProfitData.periods?.map((period) => filterPeriodWithoutLobby(period)),
      ...(filteredTotals
        ? { totals: filteredTotals.totals, modules: filteredTotals.modules }
        : {}),
    };
  }, [rawPeriodProfitData, includeLobby]);
  const user = asRecord(extractData(syncData?.endpoints.user?.data) ?? sessionUser);
  const overview = asRecord(extractData(syncData?.endpoints.overview?.data));
  const levelInfo = asRecord(extractData(syncData?.endpoints.levelInfo?.data));
  const peResources = getListItems(syncData?.endpoints.resourcesPe?.data);
  const pcResources = getListItems(syncData?.endpoints.resourcesPc?.data);
  const allResources = [...peResources, ...pcResources];
  const { ownItemIds, ownItemNames } = useMemo(() => {
    const ids = new Set<string>();
    const names = new Set<string>();
    const list = [
      ...getListItems(syncData?.endpoints.resourcesPe?.data),
      ...getListItems(syncData?.endpoints.resourcesPc?.data),
    ];
    for (const item of list) {
      const id = readString(item, ["item_id", "itemId", "id"]);
      const name = readString(item, ["item_name", "itemName", "name"]);
      if (id) ids.add(id);
      if (name) names.add(name);
    }
    return { ownItemIds: ids, ownItemNames: names };
  }, [syncData?.endpoints.resourcesPe?.data, syncData?.endpoints.resourcesPc?.data]);
  const settlement = syncData?.settlement ?? {
    start: "2026-06-23",
    end: "2026-07-22",
    formula: settlementFormula,
    rate: DIAMOND_TO_CASH_RATE,
  };

  const hasOfficialThisMonthDiamonds = hasNumberValue(overview, overviewKeys.thisMonthDiamond);
  const hasOfficialLastMonthDiamonds = hasNumberValue(overview, overviewKeys.lastMonthDiamond);
  const hasOfficialYesterdayDiamonds = hasNumberValue(overview, overviewKeys.yesterdayDiamond);
  const hasOfficialDays14AverageDiamonds = hasNumberValue(overview, overviewKeys.days14AverageDiamond);
  const hasThisMonthDownloads = hasNumberValue(overview, overviewKeys.thisMonthDownload);
  const hasYesterdayDownloads = hasNumberValue(overview, overviewKeys.yesterdayDownload);
  const officialThisMonthDiamonds = readNumber(overview, overviewKeys.thisMonthDiamond);
  const officialLastMonthDiamonds = readNumber(overview, overviewKeys.lastMonthDiamond);
  const officialYesterdayDiamonds = readNumber(overview, overviewKeys.yesterdayDiamond);
  const officialDays14AverageDiamonds = readNumber(overview, overviewKeys.days14AverageDiamond);
  const thisMonthDownloads = readNumber(overview, overviewKeys.thisMonthDownload);
  const yesterdayDownloads = readNumber(overview, overviewKeys.yesterdayDownload);
  const displayName = guestToolsOnly
    ? "本地工具"
    : readString(user, ["nickname", "name", "username"], "已登录开发者");
  const avatarUrl = guestToolsOnly ? "" : getAvatarUrl(user);
  const developerLevelDisplay = guestToolsOnly
    ? "未登录"
    : getDeveloperLevelDisplay(user, levelInfo);
  const unextractIncome = readString(user, ["unextract_income", "unExtractIncome"], "--");
  const upgradeNeedExp = Math.max(
    readNumber(levelInfo, ["exp_ceiling", "expCeiling"]) -
      readNumber(levelInfo, ["total_exp", "totalExp"]),
    0,
  );
  const realtimeItems = realtimeData?.items ?? [];
  const rawPeriodCards: PeriodProfitPeriod[] =
    periodProfitData?.periods?.length
      ? periodProfitData.periods
      : periodProfitData?.totals
        ? [
            {
              key: `${settlement.start}_${settlement.end}`,
              label: "当前周期",
              status: "current" as const,
              start: settlement.start,
              end: settlement.end,
              queryEnd: settlement.end,
              settlementDate: "",
              dateRange: {
                startYmd: settlement.start.replace(/-/g, ""),
                endYmd: settlement.end.replace(/-/g, ""),
              },
              totals: periodProfitData.totals,
              modules: periodProfitData.modules,
              partial: periodProfitData.partial,
            },
          ]
        : [];
  const periodCards = rawPeriodCards.map((period) => applyPeriodLobbyRatio(period, displayRatio)).sort((a, b) => {
    if (a.status === b.status) return a.start.localeCompare(b.start);
    return a.status === "current" ? -1 : 1;
  });
  const [activeSection, setActiveSection] = useState(guestToolsOnly ? "chunker" : "overview");
  const [mountedSections, setMountedSections] = useState<Record<string, boolean>>(
    guestToolsOnly ? { chunker: true } : {},
  );
  const [isMailboxOpen, setIsMailboxOpen] = useState(false);
  const [mailboxUnreadCount, setMailboxUnreadCount] = useState(0);
  const [isAccountCenterOpen, setIsAccountCenterOpen] = useState(false);
  const [communityRefreshNonce, setCommunityRefreshNonce] = useState(0);
  const [releaseHandoff, setReleaseHandoff] = useState<SelfTestUploadHandoff | null>(null);
  const [selectedPeriodKey, setSelectedPeriodKey] = useState("");
  const [periodSourceFilter, setPeriodSourceFilter] = useState<"all" | "resource" | "lobby">("all");
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [historyOptions, setHistoryOptions] = useState<HistoricalPeriodOption[]>([]);
  const [historyKey, setHistoryKey] = useState("");
  const [historyPeriod, setHistoryPeriod] = useState<PeriodProfitPeriod | null>(null);
  const ratioHistoryPeriod = useMemo(
    () => historyPeriod ? applyPeriodLobbyRatio(historyPeriod, displayRatio) : null,
    [historyPeriod, displayRatio],
  );
  const displayHistoryPeriod = useMemo(
    () => (ratioHistoryPeriod && !includeLobby ? filterPeriodWithoutLobby(ratioHistoryPeriod) : ratioHistoryPeriod),
    [ratioHistoryPeriod, includeLobby],
  );
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const historyRequest = useRef<AbortController | null>(null);
  const [selectedRealtimeKey, setSelectedRealtimeKey] = useState("");
  const [sidebarWeather, setSidebarWeather] = useState<SidebarWeather>({
    city: "Luoyue",
    condition: "天气同步中",
    status: "loading",
  });
  const periodKeys = periodCards.map((period) => period.key).join("|");
  const realtimeKeys = realtimeItems.map(getRealtimeItemKey).join("|");

  useEffect(() => () => historyRequest.current?.abort(), []);

  useEffect(() => {
    if (!includeLobby && periodSourceFilter === "lobby") {
      setPeriodSourceFilter("all");
    }
  }, [includeLobby, periodSourceFilter]);

  const syncMailboxUnread = useMemo(() => {
    const raw = extractData(syncData?.endpoints.mailbox?.data);
    if (typeof raw === "number" && Number.isFinite(raw)) return Math.max(0, Math.floor(raw));
    const rec = asRecord(raw);
    return Math.max(0, Math.floor(readNumber(rec, ["count", "unread_count", "unread"])));
  }, [syncData?.endpoints.mailbox?.data]);

  useEffect(() => {
    if (!syncData?.endpoints.mailbox?.ok) return;
    setMailboxUnreadCount(syncMailboxUnread);
  }, [syncData?.endpoints.mailbox?.ok, syncMailboxUnread]);

  useEffect(() => {
    if (!periodCards.length) return;
    if (periodCards.some((period) => period.key === selectedPeriodKey)) return;
    setSelectedPeriodKey(periodCards[0].key);
  }, [periodKeys, selectedPeriodKey]);

  useEffect(() => {
    if (!realtimeItems.length) {
      if (selectedRealtimeKey) setSelectedRealtimeKey("");
      return;
    }
    if (realtimeItems.some((item) => getRealtimeItemKey(item) === selectedRealtimeKey)) return;
    setSelectedRealtimeKey(getRealtimeItemKey(realtimeItems[0]));
  }, [realtimeKeys, selectedRealtimeKey]);

  useEffect(() => {
    let cancelled = false;
    const abortController = new AbortController();

    if (!("geolocation" in navigator)) {
      setSidebarWeather({ city: "Luoyue", condition: "--", status: "error" });
      return () => abortController.abort();
    }

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const { latitude, longitude } = position.coords;
        try {
          const [weatherResponse, placeResponse] = await Promise.all([
            fetch(
              `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,weather_code&timezone=auto`,
              { signal: abortController.signal },
            ),
            fetch(
              `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=zh`,
              { signal: abortController.signal },
            ),
          ]);
          if (!weatherResponse.ok) throw new Error("weather request failed");

          const weatherPayload = (await weatherResponse.json()) as {
            current?: { temperature_2m?: number; weather_code?: number };
          };
          const placePayload = placeResponse.ok
            ? ((await placeResponse.json()) as {
                city?: string;
                locality?: string;
                principalSubdivision?: string;
                countryName?: string;
              })
            : {};

          if (cancelled) return;
          setSidebarWeather({
            province: placePayload.principalSubdivision?.trim(),
            city:
              placePayload.city?.trim() ||
              placePayload.locality?.trim() ||
              placePayload.principalSubdivision?.trim() ||
              placePayload.countryName?.trim() ||
              "当前位置",
            condition: getWeatherLabel(weatherPayload.current?.weather_code),
            temperature: weatherPayload.current?.temperature_2m,
            status: "ready",
          });
        } catch {
          if (!cancelled) {
            setSidebarWeather({ city: "Luoyue", condition: "--", status: "error" });
          }
        }
      },
      () => {
        if (!cancelled) {
          setSidebarWeather({ city: "Luoyue", condition: "天气待授权", status: "blocked" });
        }
      },
      { enableHighAccuracy: false, maximumAge: 15 * 60 * 1000, timeout: 8000 },
    );

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, []);

  const selectedPeriod = isHistoryOpen
    ? displayHistoryPeriod ?? undefined
    : periodCards.find((period) => period.key === selectedPeriodKey) ?? periodCards[0];
  const historyYear = historyOptions.find((period) => period.key === historyKey)?.end.slice(0, 4) ?? "";
  const historyYears = [...new Set(historyOptions.map((period) => period.end.slice(0, 4)))];
  const selectedPeriodTotals = selectedPeriod?.totals;
  const selectedPeriodModules = (selectedPeriod?.modules ?? []).filter((module) => module.flowDiamonds > 0);
  const selectedPeriodOfficialCount = selectedPeriodModules.filter((module) => module.source !== "lobby").length;
  const selectedPeriodLobbyCount = selectedPeriodModules.filter((module) => module.source === "lobby").length;
  const filteredPeriodModules = selectedPeriodModules.filter((module) => {
    if (periodSourceFilter === "lobby") return module.source === "lobby";
    if (periodSourceFilter === "resource") return module.source !== "lobby";
    return true;
  });
  const canExportSelectedPeriod = Boolean(selectedPeriod && selectedPeriodTotals && selectedPeriodModules.length);
  const selectedLobbyIncome = selectedPeriodModules
    .filter((module) => module.source === "lobby")
    .reduce((sum, module) => sum + module.totalIncome, 0);
  const selectedOfficialGrossIncome = selectedPeriodTotals
    ? Math.max(selectedPeriodTotals.totalIncome - selectedLobbyIncome, 0)
    : 0;
  const selectedOfficialNetIncome = selectedPeriodTotals
    ? Math.max(selectedPeriodTotals.netIncome - selectedLobbyIncome, 0)
    : 0;
  const selectedOfficialTaxRatio =
    selectedOfficialGrossIncome > 0
      ? Math.max(0, Math.min(1, selectedOfficialNetIncome / selectedOfficialGrossIncome))
      : 1;
  const getSelectedPeriodModuleNetIncome = (module: (typeof selectedPeriodModules)[number]) =>
    module.source === "lobby" ? module.totalIncome : module.totalIncome * selectedOfficialTaxRatio;
  const getSelectedPeriodModuleTax = (module: (typeof selectedPeriodModules)[number]) =>
    module.source === "lobby" ? 0 : Math.max(module.totalIncome - getSelectedPeriodModuleNetIncome(module), 0);
  const selectedRealtimeItem =
    realtimeItems.find((item) => getRealtimeItemKey(item) === selectedRealtimeKey) ?? realtimeItems[0];
  const selectedRealtimeOrders = selectedRealtimeItem?.orderItems ?? [];
  const currentProfitPeriod = periodCards.find((period) => period.status === "current");
  const pendingProfitPeriod = periodCards.find((period) => period.status === "pending-settlement");

  const navItems = [
    {
      id: "overview",
      icon: LayoutDashboard,
      title: "工作台",
      subtitle: "关键数据",
      badge: "Live",
    },
    {
      id: "income",
      icon: WalletCards,
      title: "实时收益",
      subtitle: "官方收益接口",
    },
    {
      id: "module-analysis",
      icon: BarChart3,
      title: "模组分析",
      subtitle: "趋势报告",
    },
    {
      id: "community",
      icon: MessageSquareReply,
      title: "评论反馈",
      subtitle: "查看与回复",
    },
  ];

  const releaseNavItems = [
    {
      id: "release-manage",
      icon: Rocket,
      title: "资源发布",
      subtitle: "更新 / 自测 / 提审",
    },
    {
      id: "lobby-goods",
      icon: ShoppingBag,
      title: "联大商品",
      subtitle: "联机大厅内购配置",
    },
    {
      id: "work-activity",
      icon: Trophy,
      title: "作品活动",
      subtitle: "官方征集与报名",
    },
  ];

  const otherNavItems = [
    {
      id: "chunker",
      icon: ArrowLeftRight,
      title: "存档转换",
      subtitle: "Chunker 互转",
    },
    {
      id: "selftest",
      icon: PackagePlus,
      title: "自测打包",
      subtitle: "地图 / 模组 / 材质",
    },
    {
      id: "cube-3d-text",
      icon: Type,
      title: "立体文字",
      subtitle: "3D 标题制作",
    },
    {
      id: "media-studio",
      icon: Clapperboard,
      title: "素材调整",
      subtitle: "网易规范 / 转码裁剪",
    },
  ];

  const allNavItems = [...navItems, ...releaseNavItems, ...otherNavItems];

  const periodText = selectedPeriod ? `${selectedPeriod.start} 至 ${selectedPeriod.end}` : `${settlement.start} 至 ${settlement.end}`;
  const todayYmd = getShanghaiToday();
  const homeRealtimeData =
    todayRealtimeData ?? (realtimeData?.checkDay === todayYmd ? realtimeData : null);
  const hasCurrentMonthLobbyDiamonds = typeof periodProfitData?.currentMonthLobbyDiamonds === "number";
  const currentMonthLobbyDiamonds = Math.max(0, periodProfitData?.currentMonthLobbyDiamonds ?? 0);
  const hasLastMonthLobbyDiamonds = typeof periodProfitData?.lastMonthLobbyDiamonds === "number";
  const lastMonthLobbyDiamonds = Math.max(0, periodProfitData?.lastMonthLobbyDiamonds ?? 0);
  const hasLastMonthWithLobbyDiamonds = hasOfficialLastMonthDiamonds || hasLastMonthLobbyDiamonds;
  const lastMonthWithLobbyDiamonds = officialLastMonthDiamonds + lastMonthLobbyDiamonds;
  const yesterdayLobbyDiamonds = Math.max(0, yesterdayRealtimeData?.lobbyTotalDiamonds ?? 0);
  const hasYesterdayLobbyDiamonds = Boolean(yesterdayRealtimeData);
  const todayRealtimeDiamonds = Math.max(0, homeRealtimeData?.totalDiamonds ?? 0);
  const hasTodayRealtimeDiamonds = Boolean(homeRealtimeData);
  const officialMonthBaseDiamonds = Math.max(0, officialThisMonthDiamonds);
  const thisMonthDisplayDiamonds = officialMonthBaseDiamonds + currentMonthLobbyDiamonds + todayRealtimeDiamonds;
  const hasThisMonthDisplayDiamonds =
    hasOfficialThisMonthDiamonds || hasCurrentMonthLobbyDiamonds || hasTodayRealtimeDiamonds;
  const lastMonthCompareDiamonds = officialLastMonthDiamonds;
  const lastMonthCompareLabel = "上月";
  const thisMonthNote = includeLobby
    ? `常规模组 ${formatMaybeNumber(
        hasOfficialThisMonthDiamonds,
        officialMonthBaseDiamonds,
      )} · 联大 ${formatMaybeNumber(hasCurrentMonthLobbyDiamonds, currentMonthLobbyDiamonds)} · 上月不含联大 ${formatMaybeNumber(
        hasOfficialLastMonthDiamonds,
        lastMonthCompareDiamonds,
      )} · 上月含联大 ${formatMaybeNumber(hasLastMonthWithLobbyDiamonds, lastMonthWithLobbyDiamonds)}`
    : `本月累计 ${formatMaybeNumber(
        hasOfficialThisMonthDiamonds,
        officialMonthBaseDiamonds,
      )} · 上月 ${formatMaybeNumber(hasOfficialLastMonthDiamonds, lastMonthCompareDiamonds)}`;
  const yesterdayDisplayDiamonds = Math.max(officialYesterdayDiamonds, officialYesterdayDiamonds + yesterdayLobbyDiamonds);
  const hasYesterdayDisplayDiamonds = hasOfficialYesterdayDiamonds;
  const yesterdayOfficialNote = includeLobby
    ? `常规模组 ${formatMaybeNumber(
        hasOfficialYesterdayDiamonds,
        officialYesterdayDiamonds,
      )} · 联大 ${hasYesterdayLobbyDiamonds ? formatNumber(yesterdayLobbyDiamonds) : "--"} · 常规14日均 ${formatMaybeNumber(
        hasOfficialDays14AverageDiamonds,
        officialDays14AverageDiamonds,
      )}`
    : `14日均 ${formatMaybeNumber(
        hasOfficialDays14AverageDiamonds,
        officialDays14AverageDiamonds,
      )}`;
  const realtimeLobbyDiamonds = homeRealtimeData?.lobbyTotalDiamonds ?? 0;
  const realtimeResourceDiamonds = homeRealtimeData?.resourceTotalDiamonds ?? Math.max(0, (homeRealtimeData?.totalDiamonds ?? 0) - realtimeLobbyDiamonds);
  const realtimeResourceIncome = homeRealtimeData?.resourceTotalIncome ?? displayCash(realtimeResourceDiamonds, displayRatio);
  const realtimeLobbyIncome = homeRealtimeData?.lobbyTotalIncome ?? displayCash(realtimeLobbyDiamonds, displayRatio);
  const realtimeCombinedDiamonds = homeRealtimeData?.totalDiamonds ?? 0;
  const realtimeCombinedIncome = homeRealtimeData?.totalIncome ?? realtimeResourceIncome + realtimeLobbyIncome;
  const thisMonthDisplayIncome = displayCash(thisMonthDisplayDiamonds, displayRatio);
  const yesterdayDisplayIncome = displayCash(yesterdayDisplayDiamonds, displayRatio);
  const realtimeDisplayIncome = displayCash(realtimeCombinedDiamonds, displayRatio);
  const realtimeCombinedOrders = homeRealtimeData?.orderCount ?? 0;
  const realtimeCompareDiamonds = officialYesterdayDiamonds;
  const hasRealtimeCompareDiamonds = hasOfficialYesterdayDiamonds;
  const realtimeOfficialNote = homeRealtimeData
    ? includeLobby
      ? `常规模组 ${formatNumber(realtimeResourceDiamonds)} · 联大 ${formatNumber(realtimeLobbyDiamonds)} · 订单 ${formatNumber(realtimeCombinedOrders)} 单`
      : `今日订单 ${formatNumber(realtimeCombinedOrders)} 单`
    : periodText;
  const platformResourceText = syncData
    ? `PE ${formatNumber(peResources.length)} / PC ${formatNumber(pcResources.length)}`
    : "--";
  const currentProfitText = currentProfitPeriod ? formatMoney(currentProfitPeriod.totals.netIncome) : "--";
  const pendingProfitText = pendingProfitPeriod ? formatMoney(pendingProfitPeriod.totals.netIncome) : "--";
  const currentIncomeResourceText = currentProfitPeriod
    ? `${formatNumber(currentProfitPeriod.totals.incomeResourceCount)} 个`
    : "--";
  const realtimeCombinedText = homeRealtimeData
    ? `${formatNumber(realtimeCombinedDiamonds)} / ${formatMoney(realtimeCombinedIncome)}`
    : "--";
  const realtimeOfficialText = homeRealtimeData
    ? `${formatNumber(realtimeResourceDiamonds)} / ${formatMoney(realtimeResourceIncome)}`
    : "--";
  const incomeTimeText = realtimeData?.timeRange
    ? `${realtimeData.checkDay} 00:00:00 ~ 23:59:59`
    : "按自然日口径：当天 00:00 至 23:59";

  function exportRealtimeIncomePdf() {
    if (!realtimeData || !realtimeItems.length) {
      window.alert("请先同步实时收益后再导出 PDF。");
      return;
    }
    try {
      const result = downloadRealtimeIncomePdf({
        userName: displayName,
        data: realtimeData,
        items: realtimeItems,
      });
      void Promise.resolve(result).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        window.alert(`PDF 生成失败：${message}`);
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      window.alert(`PDF 生成失败：${message}`);
    }
  }

  function exportSelectedPeriodProfitPdf() {
    if (!selectedPeriod || !canExportSelectedPeriod) return;
    try {
      const result = downloadPeriodProfitPdf({
        userName: displayName,
        period: selectedPeriod,
        modules: selectedPeriodModules.map((module) => ({
          ...module,
          netIncome: getSelectedPeriodModuleNetIncome(module),
          tax: getSelectedPeriodModuleTax(module),
        })),
      });
      void Promise.resolve(result).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        window.alert(`PDF 生成失败：${message}`);
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      window.alert(`PDF 生成失败：${message}`);
    }
  }

  function exportSelectedPeriodProfitExcel() {
    if (!selectedPeriod || !selectedPeriodTotals || !selectedPeriodModules.length) return;

    const columns: ExcelColumn[] = [
      { key: "index", label: "序号", format: "integer", align: "center", width: 64, nowrap: true },
      { key: "period", label: "周期", width: 300 },
      { key: "name", label: "资源/商品名称", width: 380 },
      { key: "itemId", label: "资源ID", width: 220, nowrap: true },
      { key: "platform", label: "平台", align: "center", width: 72, nowrap: true },
      { key: "source", label: "收益类型", width: 170, nowrap: true },
      { key: "days", label: "统计天数", format: "integer", align: "center", width: 96, nowrap: true },
      { key: "diamonds", label: "周期钻石", format: "integer", width: 120, nowrap: true },
      { key: "flowIncome", label: "流水金额", format: "money", width: 120, nowrap: true },
      { key: "baseShare", label: "开发者分成", format: "money", width: 120, nowrap: true },
      { key: "shareReturn", label: "分成返还", format: "money", width: 120, nowrap: true },
      { key: "developerShare", label: "分成合计", format: "money", width: 120, nowrap: true },
      { key: "moduleIncentive", label: "模组激励", format: "money", width: 120, nowrap: true },
      { key: "estimatedIncome", label: "税前预计", format: "money", width: 125, nowrap: true },
      { key: "afterTaxEstimate", label: "税后参考", format: "money", width: 125, nowrap: true },
      { key: "taxEstimate", label: "税费参考", format: "money", width: 125, nowrap: true },
    ];
    const rows = selectedPeriodModules.map((module, index) => {
      const isLobbyModule = module.source === "lobby";
      const afterTaxEstimate = getSelectedPeriodModuleNetIncome(module);
      const taxEstimate = getSelectedPeriodModuleTax(module);
      return {
        index: index + 1,
        period: `${selectedPeriod.start} ~ ${selectedPeriod.end}`,
        status: selectedPeriod.label,
        name: module.itemName,
        itemId: module.itemId,
        platform: module.platform.toUpperCase(),
        source: module.sourceLabel ?? (isLobbyModule ? "联大商品收益" : "常规模组收益"),
        days: module.days == null ? "待确认" : Math.round(module.days),
        diamonds: Math.round(module.flowDiamonds),
        flowIncome: formatExportMoney(module.flowIncome),
        baseShare: formatExportMoney(module.baseShare),
        shareReturn: formatExportMoney(module.shareReturn),
        developerShare: formatExportMoney(module.developerShare),
        moduleIncentive: formatExportMoney(module.moduleIncentive),
        estimatedIncome: formatExportMoney(module.totalIncome),
        afterTaxEstimate: formatExportMoney(afterTaxEstimate),
        taxEstimate: formatExportMoney(taxEstimate),
        rule: isLobbyModule
          ? `联大商品：钻石流水按 0.01 × ${displayRatio} 直接折算为税后预计，不参与常规模组分成返还、流水激励、模组激励，按联大商品收益口径汇总`
          : "常规模组：开发者分成 + 分成返还 + 模组激励 + 流水激励，税后按周期税额比例参考",
        error: module.ok ? "OK" : module.error ?? "接口失败",
      };
    });
    const footerRow: Record<string, ExcelCell> = {
      diamonds: Math.round(selectedPeriodModules.reduce((sum, module) => sum + module.flowDiamonds, 0)),
      flowIncome: formatExportMoney(selectedPeriodModules.reduce((sum, module) => sum + module.flowIncome, 0)),
      baseShare: formatExportMoney(selectedPeriodModules.reduce((sum, module) => sum + module.baseShare, 0)),
      shareReturn: formatExportMoney(selectedPeriodModules.reduce((sum, module) => sum + module.shareReturn, 0)),
      developerShare: formatExportMoney(selectedPeriodModules.reduce((sum, module) => sum + module.developerShare, 0)),
      moduleIncentive: formatExportMoney(selectedPeriodModules.reduce((sum, module) => sum + module.moduleIncentive, 0)),
      estimatedIncome: formatExportMoney(selectedPeriodModules.reduce((sum, module) => sum + module.totalIncome, 0)),
      afterTaxEstimate: formatExportMoney(
        selectedPeriodModules.reduce((sum, module) => sum + getSelectedPeriodModuleNetIncome(module), 0),
      ),
      taxEstimate: formatExportMoney(
        selectedPeriodModules.reduce((sum, module) => sum + getSelectedPeriodModuleTax(module), 0),
      ),
    };

    downloadExcelTable({
      fileName: `Luoyue-周期收益-${selectedPeriod.label}-${selectedPeriod.start}-${selectedPeriod.end}`,
      title: `Luoyue MCDevManager ${selectedPeriod.label}收益明细`,
      summaryRows: [
        ["周期", `${selectedPeriod.label} · ${selectedPeriod.start} 至 ${selectedPeriod.end}`],
        ["结算日", selectedPeriod.settlementDate || "--"],
        ["周期钻石", formatNumber(selectedPeriodTotals.flowDiamonds)],
        ["税前预计", formatMoney(selectedPeriodTotals.totalIncome)],
        ["税后预计", formatMoney(selectedPeriodTotals.netIncome)],
        ["税费", formatMoney(selectedPeriodTotals.tax)],
        ["开发者分成", formatMoney(selectedPeriodTotals.baseShare)],
        ["分成返还", formatMoney(selectedPeriodTotals.shareReturn)],
        ["模组激励", formatMoney(selectedPeriodTotals.moduleIncentive)],
        ["流水激励", formatMoney(selectedPeriodTotals.flowIncentive)],
        ["有收益资源/商品", `${formatNumber(selectedPeriodModules.length)} 个`],
        ...(selectedPeriod.status === "historical"
          ? [["历史数据说明", "按现有规则估算，非历史结算账单；仅包含官方接口可查询的资源数据。"] as [string, string]]
          : []),
        ["导出时间", formatFullShanghaiTime(new Date())],
      ],
      columns,
      rows,
      footerRow,
    });
  }

  function startHistoryRequest() {
    historyRequest.current?.abort();
    const controller = new AbortController();
    historyRequest.current = controller;
    setHistoryPeriod(null);
    setHistoryError("");
    setIsHistoryLoading(true);
    return controller;
  }

  async function loadHistoricalPeriod(key: string) {
    const controller = startHistoryRequest();
    setHistoryKey(key);
    try {
      const params = new URLSearchParams({ period: key });
      const lobbyOn = typeof includeLobby === "boolean" ? includeLobby : true;
      if (!lobbyOn) params.set("includeLobby", "0");
      const response = await fetch(`/api/mcdev/period-profit?${params.toString()}`, {
        cache: "no-store", signal: controller.signal,
      });
      const payload = await response.json() as { ok: boolean; period?: PeriodProfitPeriod; error?: string };
      if (!response.ok || !payload.ok || payload.period?.key !== key) {
        throw new Error(payload.error || "历史周期查询失败，请重试");
      }
      if (!controller.signal.aborted) setHistoryPeriod(payload.period);
    } catch (error) {
      if (!controller.signal.aborted) {
        setHistoryError(error instanceof Error ? error.message : "历史周期查询失败，请重试");
      }
    } finally {
      if (!controller.signal.aborted) setIsHistoryLoading(false);
    }
  }

  async function openPeriodHistory() {
    setIsHistoryOpen(true);
    if (historyOptions.length) return;
    const controller = startHistoryRequest();
    try {
      const response = await fetch("/api/mcdev/period-profit?history=list", {
        cache: "no-store", signal: controller.signal,
      });
      const payload = await response.json() as { ok: boolean; periods?: HistoricalPeriodOption[]; error?: string };
      if (!response.ok || !payload.ok || !payload.periods?.length) {
        throw new Error(payload.error || "历史周期列表加载失败，请重试");
      }
      if (controller.signal.aborted) return;
      setHistoryOptions(payload.periods);
      setHistoryKey(payload.periods[0].key);
    } catch (error) {
      if (!controller.signal.aborted) {
        setHistoryError(error instanceof Error ? error.message : "历史周期列表加载失败，请重试");
      }
    } finally {
      if (!controller.signal.aborted) setIsHistoryLoading(false);
    }
  }

  function selectHistoricalPeriod(key: string) {
    historyRequest.current?.abort();
    setHistoryKey(key);
    setHistoryPeriod(null);
    setHistoryError("");
    setIsHistoryLoading(false);
  }

  function closePeriodHistory() {
    historyRequest.current?.abort();
    setIsHistoryOpen(false);
    setIsHistoryLoading(false);
  }

  function jumpToSection(id: string) {
    setMountedSections((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
    setActiveSection(id);
  }

  return (
    <main className="app-shell">
      <LiquidGlassEffects />
      <header className="utility-bar" aria-label="页面工具栏">
        <EditablePlatformName />
        <h1>{activeSection === "overview" ? "收益概览" : activeSection === "period-profit" ? "周期收益" : allNavItems.find((item) => item.id === activeSection)?.title}</h1>
        <div className="utility-context-group">
          {!guestToolsOnly ? (
            <div className="topbar-actions utility-mail-pill">
              <button
                type="button"
                className="icon-button mailbox-topbar-btn"
                title={mailboxUnreadCount > 0 ? `网易官方邮件（${mailboxUnreadCount} 封未读）` : "查看网易官方邮件"}
                aria-label="查看网易官方邮件"
                onClick={() => setIsMailboxOpen(true)}
              >
                <Mail size={18} aria-hidden="true" />
                {mailboxUnreadCount > 0 ? (
                  <em className="mailbox-unread-badge">
                    {mailboxUnreadCount > 99 ? "99+" : mailboxUnreadCount}
                  </em>
                ) : null}
              </button>
            </div>
          ) : null}
          <div className="utility-context" aria-label="时间、定位与天气">
            <LiveUtilityClock />
            <div className="utility-weather">
              <MapPin size={15} aria-hidden="true" />
              <span>{formatWeatherSummary(sidebarWeather)}</span>
            </div>
          </div>
        </div>
        <div className={`topbar-actions ${guestToolsOnly ? "utility-guest-actions" : ""}`}>
          {guestToolsOnly ? (
            <button
              type="button"
              className="icon-button utility-guest-login-btn"
              title="前往登录网易开发者账号"
              aria-label="前往登录网易开发者账号"
              onClick={onLogout}
            >
              <LogIn size={15} aria-hidden="true" />
              <span>去登录</span>
            </button>
          ) : (
            <>
              <button
                className="icon-button"
                title="同步数据"
                aria-label="同步数据"
                disabled={isSyncing || (activeSection === "community" && isCommunitySyncing)}
                onClick={async () => {
                  if (activeSection === "community" || syncData?.endpoints.comments || syncData?.endpoints.feedback) {
                    setCommunityRefreshNonce((n) => n + 1);
                  }
                  await Promise.all([
                    onSync({ scope: "core" }),
                    onSyncTodayRealtime(),
                  ]);
                }}
              >
                <RefreshCw
                  size={18}
                  className={isSyncing || (activeSection === "community" && isCommunitySyncing) ? "is-spinning" : ""}
                  aria-hidden="true"
                />
              </button>
              <button className="icon-button" title="切换 / 退出账号" aria-label="切换或退出账号" onClick={onLogout}>
                <LogOut size={18} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </header>
      <aside className="sidebar" aria-label="主导航">
        {guestToolsOnly ? (
          <button
            type="button"
            className="account-card is-clickable"
            title="当前为离线工具模式，点击前往登录网易开发者账号"
            aria-label="前往登录网易开发者账号"
            onClick={onLogout}
          >
            <div className="account-avatar">
              <Wrench size={18} aria-hidden="true" />
            </div>
            <div>
              <strong>{displayName}</strong>
              <span className="account-level" title={developerLevelDisplay}>{developerLevelDisplay}</span>
            </div>
            <LogIn size={16} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            className="account-card is-clickable"
            title="查看个人信息、收益结算与等级信用"
            aria-label="查看个人信息、收益结算与等级信用"
            onClick={() => setIsAccountCenterOpen(true)}
          >
            <div className="account-avatar">
              {avatarUrl ? (
                <img src={avatarUrl} alt={displayName} referrerPolicy="no-referrer" />
              ) : (
                displayName.slice(0, 2)
              )}
            </div>
            <div>
              <strong>{displayName}</strong>
              <span className="account-level" title={developerLevelDisplay}>{developerLevelDisplay}</span>
            </div>
            <BadgeCheck size={18} aria-hidden="true" />
          </button>
        )}

        {!guestToolsOnly ? (
          <>
            <div className="sidebar-section-label sidebar-section-extra sidebar-section-first">工作空间</div>
            <nav className="nav-list">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeSection === item.id || (item.id === "overview" && activeSection === "period-profit");
                return (
                  <button
                    className={`nav-button ${isActive ? "is-active" : ""}`}
                    key={item.id}
                    type="button"
                    title={item.title}
                    aria-label={item.title}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => jumpToSection(item.id)}
                  >
                    <Icon size={18} aria-hidden="true" />
                    <span>
                      <strong>{item.title}</strong>
                      <small>{item.subtitle}</small>
                    </span>
                    {item.badge ? <em>{item.badge}</em> : null}
                  </button>
                );
              })}
            </nav>

            <div className="sidebar-section-label sidebar-section-extra">发布管理</div>
            <nav className="nav-list" aria-label="发布管理">
              {releaseNavItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeSection === item.id;
                return (
                  <button
                    className={`nav-button ${isActive ? "is-active" : ""}`}
                    key={item.id}
                    type="button"
                    title={item.title}
                    aria-label={item.title}
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => jumpToSection(item.id)}
                  >
                    <Icon size={18} aria-hidden="true" />
                    <span>
                      <strong>{item.title}</strong>
                      <small>{item.subtitle}</small>
                    </span>
                  </button>
                );
              })}
            </nav>
          </>
        ) : null}

        <div className={`sidebar-section-label sidebar-section-extra ${guestToolsOnly ? "sidebar-section-first" : ""}`}>其他功能</div>
        <nav className="nav-list" aria-label="其他功能">
          {otherNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                className={`nav-button ${isActive ? "is-active" : ""}`}
                key={item.id}
                type="button"
                title={item.title}
                aria-label={item.title}
                aria-current={isActive ? "page" : undefined}
                onClick={() => jumpToSection(item.id)}
              >
                <Icon size={18} aria-hidden="true" />
                <span>
                  <strong>{item.title}</strong>
                  <small>{item.subtitle}</small>
                </span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-preferences">
          <div className="sidebar-section-label">偏好设置</div>
          <IncomeSettings
            ratio={displayRatio}
            includeLobby={includeLobby}
            onSave={({ ratio: nextRatio, includeLobby: nextLobby }) => {
              setDisplayRatio(nextRatio);
              if (nextLobby !== includeLobby) {
                onIncludeLobbyChange(nextLobby);
              }
            }}
          />
        </div>
      </aside>

      <section className="workspace">
        {error ? <p className="auth-error dashboard-error">{error}</p> : null}

        <section
          className="metric-grid"
          hidden={activeSection !== "overview"}
          id="overview"
          aria-label="真实关键指标"
        >
          <MetricCard
            icon={PackageCheck}
            label="本月钻石"
            note={thisMonthNote}
            share={
              includeLobby && syncData && hasThisMonthDisplayDiamonds
                ? {
                    official: officialMonthBaseDiamonds + realtimeResourceDiamonds,
                    lobby: currentMonthLobbyDiamonds + realtimeLobbyDiamonds,
                    officialLabel: "常规",
                    lobbyLabel: "联大",
                  }
                : undefined
            }
            breakdown={
              includeLobby
                ? [
                    {
                      label: "常规模组",
                      value: formatMaybeNumber(hasOfficialThisMonthDiamonds, officialMonthBaseDiamonds),
                      dot: "official",
                    },
                    {
                      label: "联大",
                      value: formatMaybeNumber(hasCurrentMonthLobbyDiamonds, currentMonthLobbyDiamonds),
                      dot: "lobby",
                    },
                    {
                      label: "上月不含联大",
                      value: formatMaybeNumber(hasOfficialLastMonthDiamonds, lastMonthCompareDiamonds),
                      dot: "neutral",
                    },
                    {
                      label: "上月含联大",
                      value: formatMaybeNumber(hasLastMonthWithLobbyDiamonds, lastMonthWithLobbyDiamonds),
                      dot: "neutral",
                    },
                  ]
                : [
                    {
                      label: "今日实时",
                      value: homeRealtimeData ? formatNumber(realtimeResourceDiamonds) : "--",
                      dot: "official",
                    },
                    {
                      label: "上月",
                      value: formatMaybeNumber(hasOfficialLastMonthDiamonds, lastMonthCompareDiamonds),
                      dot: "neutral",
                    },
                  ]
            }
            trend={
              <TrendBadge
                average={hasOfficialLastMonthDiamonds ? lastMonthCompareDiamonds : null}
                label={lastMonthCompareLabel}
                value={hasOfficialThisMonthDiamonds ? officialThisMonthDiamonds : null}
              />
            }
            tone="cyan"
            value={syncData && hasThisMonthDisplayDiamonds ? formatNumber(thisMonthDisplayDiamonds) : "--"}
            valueExtra={
              syncData
                ? formatMaybeMoney(hasThisMonthDisplayDiamonds, thisMonthDisplayIncome)
                : undefined
            }
          />
          <MetricCard
            icon={ShoppingBag}
            label="昨日钻石"
            note={yesterdayOfficialNote}
            share={
              includeLobby && syncData && hasYesterdayDisplayDiamonds
                ? {
                    official: officialYesterdayDiamonds,
                    lobby: yesterdayLobbyDiamonds,
                    officialLabel: "常规",
                    lobbyLabel: "联大",
                  }
                : undefined
            }
            breakdown={
              includeLobby
                ? [
                    {
                      label: "常规模组",
                      value: formatMaybeNumber(hasOfficialYesterdayDiamonds, officialYesterdayDiamonds),
                      dot: "official",
                    },
                    {
                      label: "联大",
                      value: hasYesterdayLobbyDiamonds ? formatNumber(yesterdayLobbyDiamonds) : "--",
                      dot: "lobby",
                    },
                    {
                      label: "常规14日均",
                      value: formatMaybeNumber(hasOfficialDays14AverageDiamonds, officialDays14AverageDiamonds),
                      dot: "neutral",
                    },
                  ]
                : [
                    {
                      label: "14日均",
                      value: formatMaybeNumber(hasOfficialDays14AverageDiamonds, officialDays14AverageDiamonds),
                      dot: "neutral",
                    },
                  ]
            }
            trend={
              <TrendBadge
                average={hasOfficialDays14AverageDiamonds ? officialDays14AverageDiamonds : null}
                label={includeLobby ? "常规14日均" : "14日均"}
                value={hasOfficialYesterdayDiamonds ? officialYesterdayDiamonds : null}
              />
            }
            tone="amber"
            value={syncData && hasYesterdayDisplayDiamonds ? formatNumber(yesterdayDisplayDiamonds) : "--"}
            valueExtra={
              syncData
                ? formatMaybeMoney(hasYesterdayDisplayDiamonds, yesterdayDisplayIncome)
                : undefined
            }
          />
          <MetricCard
            icon={WalletCards}
            label="实时收益"
            note={realtimeOfficialNote}
            share={
              includeLobby && homeRealtimeData
                ? {
                    official: realtimeResourceDiamonds,
                    lobby: realtimeLobbyDiamonds,
                    officialLabel: "常规",
                    lobbyLabel: "联大",
                  }
                : undefined
            }
            breakdown={
              homeRealtimeData
                ? includeLobby
                  ? [
                      {
                        label: "常规模组",
                        value: formatNumber(realtimeResourceDiamonds),
                        dot: "official",
                      },
                      {
                        label: "联大",
                        value: formatNumber(realtimeLobbyDiamonds),
                        dot: "lobby",
                      },
                      {
                        label: "今日订单",
                        value: `${formatNumber(realtimeCombinedOrders)} 单`,
                        dot: "neutral",
                      },
                    ]
                  : [
                      {
                        label: "今日订单",
                        value: `${formatNumber(realtimeCombinedOrders)} 单`,
                        dot: "neutral",
                      },
                    ]
                : undefined
            }
            trend={<TrendBadge average={hasRealtimeCompareDiamonds ? realtimeCompareDiamonds : null} label="昨日" value={homeRealtimeData ? realtimeResourceDiamonds : null} />}
            tone="coral"
            value={homeRealtimeData ? formatNumber(realtimeCombinedDiamonds) : "--"}
            valueExtra={homeRealtimeData ? formatMoney(realtimeDisplayIncome) : undefined}
          />
        </section>

        <section
          className="period-profit-strip"
          hidden={activeSection !== "overview"}
          aria-label="当月周期收益"
        >
          <header className="period-overview-heading">
            <div className="period-overview-title-group">
              <h2>周期现金收益</h2>
              <span>按网易开发者结算窗口自动滚动核算</span>
            </div>
            <button
              className="panel-tool"
              type="button"
              disabled={isPeriodProfitSyncing}
              onClick={onSyncPeriodProfit}
            >
              <RefreshCw size={15} className={isPeriodProfitSyncing ? "is-spinning" : ""} aria-hidden="true" />
              {isPeriodProfitSyncing ? "计算中" : "重算现金"}
            </button>
          </header>
          <div className="period-profit-list">
            {periodCards.length ? (
              periodCards.map((period) => (
                <button
                  className={`period-profit-card ${period.key === selectedPeriod?.key ? "is-active" : ""}`}
                  data-status={period.status}
                  type="button"
                  key={period.key}
                  onClick={() => {
                    closePeriodHistory();
                    setSelectedPeriodKey(period.key);
                    setActiveSection("period-profit");
                  }}
                >
                  <span className="period-profit-context">
                    <span className="period-profit-label">{period.label}</span>
                    <small>{period.start} 至 {period.end}</small>
                    <em className="period-diamond-pill">{formatNumber(period.totals.flowDiamonds)} 钻石</em>
                  </span>
                  <span className="period-profit-copy">
                    <span className="period-amount-label">税后预计收益</span>
                    <strong>{formatMoney(period.totals.netIncome)}</strong>
                    <span className="period-sub-pills">
                      <em>税前 {formatMoney(period.totals.totalIncome)}</em>
                      <em className="is-incentive">含激励 {formatMoney(period.totals.flowIncentive + period.totals.moduleIncentive)}</em>
                    </span>
                  </span>
                  <span className="period-profit-side">
                    <b>{formatNumber(period.totals.incomeResourceCount)}</b>
                    {period.status === "pending-settlement" ? (
                      <small className="period-settlement-date">结算日 <time dateTime={period.settlementDate ?? undefined}>{period.settlementDate ?? "--"}</time></small>
                    ) : (
                      <small>有收益模组</small>
                    )}
                  </span>
                  <span className="period-profit-action">
                    查看明细<ChevronRight size={15} aria-hidden="true" />
                  </span>
                </button>
              ))
            ) : (
              <button
                className="period-profit-card is-empty"
                data-status="current"
                type="button"
                onClick={() => setActiveSection("period-profit")}
              >
                <span className="profit-orb">
                  <WalletCards size={22} aria-hidden="true" />
                </span>
                <span className="period-profit-copy">
                  <small>当月周期收益 · {periodText}</small>
                  <strong>{isPeriodProfitSyncing ? "同步中…" : "待同步"}</strong>
                  <em>{isPeriodProfitSyncing ? "正在拉取最新周期钻石与结算明细…" : "同步后显示预计税后人民币，周期钻石数放在下方。"}</em>
                </span>
                <span className="period-profit-side">
                  <b>--</b>
                  <small>有收益模组</small>
                </span>
                <span className="period-profit-action">
                  查看明细<ChevronRight size={15} aria-hidden="true" />
                </span>
              </button>
            )}
          </div>
        </section>

        <section className={`dashboard-grid ${activeSection === "overview" ? "" : "single-view"}`}>
          <Panel
            className="profit-panel"
            hidden={activeSection !== "income"}
            id="income"
            eyebrow="Realtime Profit"
            title="每日收入"
            action={
              <div className="panel-action-group">
                <input
                  aria-label="实时收益日期"
                  className="date-input"
                  type="date"
                  value={realtimeDay}
                  onChange={(event) => onRealtimeDayChange(event.target.value)}
                />
                <button
                  className="panel-tool primary-tool"
                  type="button"
                  onClick={exportRealtimeIncomePdf}
                >
                  <FileText size={15} aria-hidden="true" />
                  导出PDF
                </button>
                <button className="panel-tool" type="button" disabled={isRealtimeSyncing} onClick={onSyncRealtime}>
                  <RefreshCw size={15} className={isRealtimeSyncing ? "is-spinning" : ""} aria-hidden="true" />
                  {isRealtimeSyncing ? "同步中" : "重新同步"}
                </button>
              </div>
            }
          >
            <div className="profit-summary realtime-quick-summary">
              <div>
                <span>查询日期</span>
                <strong>{realtimeData?.checkDay ?? realtimeDay}</strong>
              </div>
              <div>
                <span>合计钻石</span>
                <strong>{realtimeData ? formatNumber(realtimeData.totalDiamonds) : "--"}</strong>
              </div>
              <div>
                <span>人民币换算</span>
                <strong>{realtimeData ? formatMoney(realtimeData.totalIncome) : "--"}</strong>
              </div>
            </div>

            <div className="realtime-totals-band" aria-label="实时收益汇总" data-single-source={includeLobby ? undefined : "1"}>
              <div className="realtime-band-heading">
                <h3>{includeLobby ? "收益构成" : "当日收益汇总"}</h3>
                <span>{realtimeData ? formatNumber(realtimeData.incomeResourceCount) : "--"} 个有收益</span>
              </div>
              <div className="realtime-combined-total">
                <span>{includeLobby ? "常规模组 + 联大商品" : "当日合计"}</span>
                <strong>{realtimeData ? formatMoney(realtimeData.totalIncome) : "--"}</strong>
                <small>{realtimeData ? formatNumber(realtimeData.totalDiamonds) : "--"} 钻石</small>
              </div>
              {includeLobby ? (
                <>
                  <div className="realtime-source-total" data-source="resource">
                    <span>常规模组</span>
                    <strong>{realtimeData ? formatMoney(realtimeData.resourceTotalIncome ?? displayCash(realtimeData.resourceTotalDiamonds ?? 0, displayRatio)) : "--"}</strong>
                    <small>{realtimeData ? formatNumber(realtimeData.resourceTotalDiamonds ?? 0) : "--"} 钻石</small>
                  </div>
                  <div className="realtime-source-total" data-source="lobby">
                    <span>联大商品</span>
                    <strong>{realtimeData ? formatMoney(realtimeData.lobbyTotalIncome ?? displayCash(realtimeData.lobbyTotalDiamonds ?? 0, displayRatio)) : "--"}</strong>
                    <small>{realtimeData ? formatNumber(realtimeData.lobbyTotalDiamonds ?? 0) : "--"} 钻石</small>
                  </div>
                </>
              ) : null}
              {includeLobby && realtimeData ? (
                <div className="realtime-composition-row">
                  <CompositionBar
                    legendMode="split"
                    ariaLabel="当日常规模组与联大收益构成比例"
                    segments={[
                      {
                        key: "official",
                        label: "常规模组",
                        value: realtimeData.resourceTotalDiamonds ?? 0,
                        displayValue: formatMoney(
                          realtimeData.resourceTotalIncome ?? displayCash(realtimeData.resourceTotalDiamonds ?? 0, displayRatio),
                        ),
                        tone: "official",
                      },
                      {
                        key: "lobby",
                        label: "联大商品",
                        value: realtimeData.lobbyTotalDiamonds ?? 0,
                        displayValue: formatMoney(
                          realtimeData.lobbyTotalIncome ?? displayCash(realtimeData.lobbyTotalDiamonds ?? 0, displayRatio),
                        ),
                        tone: "lobby",
                      },
                    ]}
                  />
                </div>
              ) : null}
            </div>
            <p className="range-note">{incomeTimeText}</p>

            {realtimeData && realtimeItems.length ? (
              <div className="realtime-detail-layout">
                <div className="realtime-list-pane">
                  <div className="realtime-list-head">
                    <div className="realtime-list-title">
                      <span>有收益模组</span>
                      <em>{formatNumber(realtimeItems.length)} 项</em>
                    </div>
                    <small>按收益降序</small>
                  </div>
                  <div className="stream-list realtime-resource-list">
                    {realtimeItems.map((item) => {
                      const itemKey = getRealtimeItemKey(item);
                      const isLobbyItem = item.source === "lobby";
                      const itemSharePct =
                        realtimeData.totalDiamonds > 0 && item.ok
                          ? Math.min(100, (item.diamonds / realtimeData.totalDiamonds) * 100)
                          : 0;
                      return (
                        <button
                          className={`stream-row stream-button ${itemKey === selectedRealtimeKey ? "is-selected" : ""}`}
                          key={itemKey}
                          type="button"
                          onClick={() => setSelectedRealtimeKey(itemKey)}
                        >
                          <div className={`stream-marker ${isLobbyItem ? "tone-amber" : "tone-green"}`} />
                          <div className="stream-info-col">
                            <div className="stream-title-row">
                              <strong>{item.itemName}</strong>
                              {includeLobby ? (
                                <em className={`source-pill ${isLobbyItem ? "is-lobby" : "is-official"}`}>
                                  {isLobbyItem ? "联大" : "常规"}
                                </em>
                              ) : null}
                            </div>
                            <span>
                              {includeLobby
                                ? `${item.platform.toUpperCase()} · ${item.sourceLabel ?? "常规模组收益"}`
                                : `${item.platform.toUpperCase()} · ID ${item.itemId}`}
                            </span>
                            {itemSharePct > 0 ? (
                              <div className="stream-share-row" aria-label={`收益占比 ${itemSharePct.toFixed(1)}%`}>
                                <span className="stream-share-track" aria-hidden="true">
                                  <span
                                    className={`stream-share-fill ${isLobbyItem ? "is-lobby" : "is-official"}`}
                                    style={{ width: `${itemSharePct.toFixed(2)}%` }}
                                  />
                                </span>
                                <em className="stream-share-pct">{itemSharePct.toFixed(1)}%</em>
                              </div>
                            ) : null}
                          </div>
                          <div className="stream-money">
                            <strong>{item.ok ? formatMoney(item.income) : "接口失败"}</strong>
                            <span>
                              {item.ok
                                ? `${formatNumber(item.diamonds)} · ${formatNumber(item.orders)} 单`
                                : item.error}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <aside className="order-detail-panel" aria-label="订单明细">
                  {selectedRealtimeItem ? (
                    <>
                      <div className="order-detail-head">
                        <div className="order-detail-badges">
                          {includeLobby ? (
                            <span className={`source-pill ${selectedRealtimeItem.source === "lobby" ? "is-lobby" : "is-official"}`}>
                              {selectedRealtimeItem.sourceLabel ?? "常规模组收益"}
                            </span>
                          ) : (
                            <span className="order-detail-id">{selectedRealtimeItem.platform.toUpperCase()}</span>
                          )}
                          <span className="order-detail-id">ID {selectedRealtimeItem.itemId}</span>
                        </div>
                        <strong>{selectedRealtimeItem.itemName}</strong>
                        <div className="order-detail-stats">
                          <div>
                            <span>当日预计</span>
                            <b>{formatMoney(selectedRealtimeItem.income)}</b>
                          </div>
                          <div>
                            <span>钻石流水</span>
                            <b>{formatNumber(selectedRealtimeItem.diamonds)}</b>
                          </div>
                          <div>
                            <span>成交订单</span>
                            <b>{formatNumber(selectedRealtimeItem.orders)} 单</b>
                          </div>
                        </div>
                      </div>
                      {selectedRealtimeOrders.length ? (
                        <>
                          <div className="order-list-toolbar">
                            <span>订单明细</span>
                            <small>共 {formatNumber(selectedRealtimeOrders.length)} 笔</small>
                          </div>
                          <div className="order-list">
                            {selectedRealtimeOrders.map((order, index) => (
                              <div className="order-row" key={order.orderId || `${selectedRealtimeItem.itemId}-${index}`}>
                                <div className="order-row-main">
                                  <strong>{order.productName || selectedRealtimeItem.itemName}</strong>
                                  <span>
                                    玩家ID {order.playerId || "--"} · 购买时间 {order.time}
                                  </span>
                                </div>
                                <div className="order-row-amount">
                                  <b>{formatMoney(order.income)}</b>
                                  <small>{formatNumber(order.diamonds)} 钻石</small>
                                </div>
                              </div>
                            ))}
                          </div>
                        </>
                      ) : (
                        <div className="empty-state compact-empty">
                          <Inbox size={22} aria-hidden="true" />
                          <strong>暂无逐笔订单</strong>
                          <span>该接口只返回了汇总值，或订单列表为空。</span>
                        </div>
                      )}
                    </>
                  ) : null}
                </aside>
              </div>
            ) : realtimeData ? (
              <div className="empty-state compact-empty">
                <Coins size={22} aria-hidden="true" />
                <strong>当前日期没有实时订单</strong>
                <span>已按全量资源请求官方实时收益接口，0 收益资源不会再补进列表。</span>
              </div>
            ) : (
              <div className="empty-state">
                <Coins size={24} aria-hidden="true" />
                <strong>还没有同步实时收益</strong>
                <span>点击“同步实时收益”后，会按资源 ID 请求每个资源的官方实时收益接口。</span>
                <span>联大商品会走官方 `lobby_incomes` 接口，并且不计任何激励。</span>
              </div>
            )}
          </Panel>

          <Panel
            className="period-detail-panel"
            hidden={activeSection !== "period-profit"}
            id="period-profit"
            eyebrow="Cash Profit"
            title="周期现金收益明细"
            action={
              <div className="panel-action-group">
                <button className="panel-tool" type="button" onClick={() => setActiveSection("overview")}>
                  <ChevronLeft size={15} aria-hidden="true" />
                  返回工作台
                </button>
                <button
                  className="panel-tool"
                  type="button"
                  aria-expanded={isHistoryOpen}
                  aria-controls="period-history-controls"
                  onClick={isHistoryOpen ? closePeriodHistory : openPeriodHistory}
                >
                  <History size={15} aria-hidden="true" />
                  {isHistoryOpen ? "返回当前周期" : "历史周期"}
                </button>
                <button
                  className="panel-tool"
                  type="button"
                  disabled={!canExportSelectedPeriod}
                  onClick={exportSelectedPeriodProfitExcel}
                >
                  <Download size={15} aria-hidden="true" />
                  导出Excel
                </button>
                <button
                  className="panel-tool primary-tool"
                  type="button"
                  disabled={!canExportSelectedPeriod}
                  onClick={exportSelectedPeriodProfitPdf}
                >
                  <FileText size={15} aria-hidden="true" />
                  下载PDF
                </button>
                {!isHistoryOpen ? <button
                  className="panel-tool"
                  type="button"
                  disabled={isPeriodProfitSyncing}
                  onClick={onSyncPeriodProfit}
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  {isPeriodProfitSyncing ? "计算中" : "重新计算"}
                </button> : null}
              </div>
            }
          >
            {isHistoryOpen ? (
              <div className="period-history-controls" id="period-history-controls">
                <div className="period-history-selects">
                  <label>
                    <span>年份</span>
                    <select
                      aria-label="历史年份"
                      value={historyYear}
                      disabled={!historyOptions.length}
                      onChange={(event) => {
                        const period = historyOptions.find((option) => option.end.startsWith(event.target.value));
                        if (period) selectHistoricalPeriod(period.key);
                      }}
                    >
                      {!historyOptions.length ? <option value="">--</option> : null}
                      {historyYears.map((year) => <option key={year} value={year}>{year} 年</option>)}
                    </select>
                  </label>
                  <label className="period-history-range">
                    <span>历史周期</span>
                    <select
                      aria-label="历史周期"
                      value={historyKey}
                      disabled={!historyOptions.length}
                      onChange={(event) => selectHistoricalPeriod(event.target.value)}
                    >
                      {!historyOptions.length ? <option value="">--</option> : null}
                      {historyOptions.filter((period) => period.end.startsWith(historyYear)).map((period) => (
                        <option key={period.key} value={period.key}>{period.start} ~ {period.end}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="panel-tool"
                    type="button"
                    disabled={!historyKey || isHistoryLoading}
                    onClick={() => void loadHistoricalPeriod(historyKey)}
                  >
                    <Search size={15} aria-hidden="true" />
                    {isHistoryLoading && historyKey ? "加载中" : historyPeriod ? "重新加载" : "加载收益"}
                  </button>
                </div>
                <p className="period-history-note">近 10 年已结束周期 · 按现有规则估算，非历史结算账单；仅包含官方接口可查询的资源数据。</p>
              </div>
            ) : null}
            {isHistoryOpen && isHistoryLoading ? (
              <div className="empty-state compact-empty" role="status" aria-live="polite">
                <RefreshCw size={24} aria-hidden="true" />
                <strong>{historyKey ? "正在加载历史收益" : "正在获取周期列表"}</strong>
                {historyKey ? <span>{historyOptions.find((period) => period.key === historyKey)?.start} ~ {historyOptions.find((period) => period.key === historyKey)?.end}</span> : null}
              </div>
            ) : isHistoryOpen && historyError ? (
              <div className="empty-state compact-empty" role="alert">
                <strong>{historyError}</strong>
                <button className="panel-tool" type="button" onClick={() => historyKey ? loadHistoricalPeriod(historyKey) : openPeriodHistory()}>重新加载</button>
              </div>
            ) : isHistoryOpen && !historyPeriod ? (
              <div className="empty-state compact-empty">
                <History size={24} aria-hidden="true" />
                <strong>尚未加载历史收益</strong>
              </div>
            ) : null}
            {selectedPeriodTotals ? (
              <>
                {!isHistoryOpen && periodCards.length > 1 ? (
                  <div className="period-switcher" aria-label="周期切换">
                    {periodCards.map((period) => {
                      const isActive = period.key === selectedPeriod?.key;
                      return (
                        <button
                          aria-pressed={isActive}
                          className={isActive ? "is-active" : ""}
                          data-status={period.status}
                          type="button"
                          key={period.key}
                          onClick={() => setSelectedPeriodKey(period.key)}
                        >
                          <span className="period-switch-label">
                            <span>{period.label}</span>
                            <em>{isActive ? "当前查看" : "切换"}</em>
                          </span>
                          <strong>{formatMoney(period.totals.netIncome)}</strong>
                          <small>
                            {period.start} 至 {period.end}
                          </small>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                <div className="period-detail-range">{selectedPeriod?.label} · {selectedPeriod?.start} 至 {selectedPeriod?.end}</div>
                {selectedPeriod?.partial ? <p className="period-data-warning" role="status">部分资源数据未获取，当前汇总可能不完整，请重新计算后确认。</p> : null}
                <div className="period-hero-sheet">
                  <div className="profit-summary cash-summary">
                    <div className="is-primary">
                      <span>税后收益</span>
                      <strong>{formatMoney(selectedPeriodTotals.netIncome)}</strong>
                    </div>
                    <div>
                      <span>周期钻石</span>
                      <strong>{formatNumber(selectedPeriodTotals.flowDiamonds)}</strong>
                    </div>
                    <div>
                      <span>税前预计</span>
                      <strong>{formatMoney(selectedPeriodTotals.totalIncome)}</strong>
                    </div>
                  </div>
                  <div className="period-composition-card">
                    <div className="period-composition-head">
                      <span>结算构成</span>
                      <small>
                        {includeLobby
                          ? `常规模组税前 ${formatMoney(selectedOfficialGrossIncome)} · 联大直算 ${formatMoney(selectedLobbyIncome)}`
                          : `税前合计 ${formatMoney(selectedOfficialGrossIncome)}`}
                      </small>
                    </div>
                    <CompositionBar
                      hideLegend
                      ariaLabel="周期现金收益构成"
                      segments={[
                        {
                          key: "baseShare",
                          label: "开发者分成",
                          value: selectedPeriodTotals.baseShare,
                          displayValue: formatMoney(selectedPeriodTotals.baseShare),
                          tone: "official",
                        },
                        {
                          key: "shareReturn",
                          label: "分成返还",
                          value: selectedPeriodTotals.shareReturn,
                          displayValue: formatMoney(selectedPeriodTotals.shareReturn),
                          tone: "teal",
                        },
                        {
                          key: "moduleIncentive",
                          label: "模组激励",
                          value: selectedPeriodTotals.moduleIncentive,
                          displayValue: formatMoney(selectedPeriodTotals.moduleIncentive),
                          tone: "purple",
                        },
                        {
                          key: "flowIncentive",
                          label: "流水激励",
                          value: selectedPeriodTotals.flowIncentive,
                          displayValue: formatMoney(selectedPeriodTotals.flowIncentive),
                          tone: "green",
                        },
                        ...(includeLobby
                          ? [
                              {
                                key: "lobby",
                                label: "联大收益",
                                value: selectedLobbyIncome,
                                displayValue: formatMoney(selectedLobbyIncome),
                                tone: "lobby" as const,
                              },
                            ]
                          : []),
                        {
                          key: "tax",
                          label: "预估税费",
                          value: selectedPeriodTotals.tax,
                          displayValue: formatMoney(selectedPeriodTotals.tax),
                          tone: "coral",
                        },
                      ]}
                    />
                    <div className="cash-breakdown">
                      <DataRow icon={Coins} dotTone="official" label="开发者分成" value={formatMoney(selectedPeriodTotals.baseShare)} />
                      <DataRow icon={ArrowUpRight} dotTone="teal" label="分成返还" value={formatMoney(selectedPeriodTotals.shareReturn)} />
                      <DataRow icon={Star} dotTone="purple" label="模组激励" value={formatMoney(selectedPeriodTotals.moduleIncentive)} />
                      <DataRow icon={BadgeCheck} dotTone="green" label="流水激励" value={formatMoney(selectedPeriodTotals.flowIncentive)} />
                      <DataRow icon={WalletCards} dotTone="coral" label="预估税费" value={formatMoney(selectedPeriodTotals.tax)} />
                    </div>
                  </div>
                </div>
                <div className="module-income-table">
                  <div className="scroll-section-divider module-list-toolbar">
                    <div className="module-list-heading">
                      <span>模组收益列表</span>
                      <em>{formatNumber(filteredPeriodModules.length)} 项</em>
                    </div>
                    {includeLobby ? (
                      <div className="period-source-filter" role="group" aria-label="按来源筛选模组">
                        <button
                          type="button"
                          className={periodSourceFilter === "all" ? "is-active" : ""}
                          onClick={() => setPeriodSourceFilter("all")}
                        >
                          全部 <span>{formatNumber(selectedPeriodModules.length)}</span>
                        </button>
                        <button
                          type="button"
                          className={periodSourceFilter === "resource" ? "is-active" : ""}
                          onClick={() => setPeriodSourceFilter("resource")}
                        >
                          常规模组 <span>{formatNumber(selectedPeriodOfficialCount)}</span>
                        </button>
                        <button
                          type="button"
                          className={periodSourceFilter === "lobby" ? "is-active" : ""}
                          onClick={() => setPeriodSourceFilter("lobby")}
                        >
                          联大 <span>{formatNumber(selectedPeriodLobbyCount)}</span>
                        </button>
                      </div>
                    ) : null}
                  </div>
                  {filteredPeriodModules.length ? (
                    <div className="module-income-scroll">
                      <div
                        className={`module-ledger-header ${includeLobby ? "" : "is-no-source"}`}
                        role="row"
                        aria-label="模组收益表头"
                      >
                        <span>#</span>
                        <span>模组名称</span>
                        {includeLobby ? <span>来源</span> : null}
                        <span className="is-num">周期钻石</span>
                        <span className="is-num">{includeLobby ? "流水 / 规则" : "流水金额"}</span>
                        <span className="is-num">分成 / 返还</span>
                        <span className="is-num">模组激励</span>
                        <span className="is-num">预估税费</span>
                        <span className="is-num">预计收益</span>
                      </div>
                      {filteredPeriodModules.map((module, index) => {
                        const isLobbyModule = module.source === "lobby";
                        const moduleNetIncome = getSelectedPeriodModuleNetIncome(module);
                        const moduleTax = getSelectedPeriodModuleTax(module);
                        const moduleSharePct =
                          selectedPeriodTotals.netIncome > 0
                            ? Math.min(100, (moduleNetIncome / selectedPeriodTotals.netIncome) * 100)
                            : 0;
                        return (
                          <article
                            className={`module-income-card module-ledger-row ${includeLobby ? "" : "is-no-source"}`}
                            data-source={module.source ?? "resource"}
                            key={`${module.source ?? "resource"}-${module.platform}-${module.itemId}`}
                          >
                            <span className="module-rank">{String(index + 1).padStart(2, "0")}</span>
                            <div className="module-title-block">
                              <strong>{module.itemName}</strong>
                              <span>
                                {module.platform.toUpperCase()} · {formatStatisticsDays(module.days)} · ID {module.itemId}
                              </span>
                            </div>
                            {includeLobby ? (
                              <div className="module-ledger-cell is-source">
                                <span className={`source-pill ${isLobbyModule ? "is-lobby" : "is-official"}`}>
                                  {isLobbyModule ? "联大" : "常规"}
                                </span>
                              </div>
                            ) : null}
                            <div className="module-ledger-cell is-num" data-label="周期钻石">
                              <strong>{formatNumber(module.flowDiamonds)}</strong>
                            </div>
                            <div className="module-ledger-cell is-num" data-label={isLobbyModule ? "结算规则" : "流水金额"}>
                              {isLobbyModule ? (
                                <strong className="is-subtle">0.01 × {displayRatio}</strong>
                              ) : (
                                <strong>{formatMoney(module.flowIncome)}</strong>
                              )}
                            </div>
                            <div className="module-ledger-cell is-num" data-label="分成 / 返还">
                              {isLobbyModule ? (
                                <span className="is-muted">—</span>
                              ) : (
                                <>
                                  <strong>{formatMoney(module.baseShare)}</strong>
                                  <small>返还 {formatMoney(module.shareReturn)}</small>
                                </>
                              )}
                            </div>
                            <div className="module-ledger-cell is-num" data-label="模组激励">
                              {isLobbyModule ? (
                                <span className="is-muted">—</span>
                              ) : (
                                <strong className={module.moduleIncentive > 0 ? "is-positive" : "is-muted"}>
                                  {formatMoney(module.moduleIncentive)}
                                </strong>
                              )}
                            </div>
                            <div className="module-ledger-cell is-num" data-label="预估税费">
                              {isLobbyModule ? (
                                <span className="is-muted">免税</span>
                              ) : (
                                <strong className="is-subtle">{formatMoney(moduleTax)}</strong>
                              )}
                            </div>
                            <div className="module-income-total module-ledger-cell is-num" data-label="预计收益">
                              <strong>{formatMoney(moduleNetIncome)}</strong>
                              <small>{moduleSharePct > 0 ? `占 ${moduleSharePct.toFixed(1)}%` : "--"}</small>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  ) : selectedPeriodModules.length ? (
                    <div className="empty-state compact-empty">
                      <WalletCards size={22} aria-hidden="true" />
                      <strong>当前筛选下暂无模组</strong>
                      <span>切换“全部”查看本周期所有有收益资源。</span>
                    </div>
                  ) : (
                    <div className="empty-state compact-empty">
                      <WalletCards size={22} aria-hidden="true" />
                      <strong>{isHistoryOpen ? "该周期暂无可查询收益数据" : "暂无模组收益"}</strong>
                      <span>{isHistoryOpen ? "官方接口未返回有收益的资源，不代表该周期实际收益为零。" : "当前周期只展示有收益的模组，0 收益资源已隐藏。"}</span>
                    </div>
                  )}
                </div>
              </>
            ) : !isHistoryOpen ? (
              <div className="empty-state">
                <WalletCards size={24} aria-hidden="true" />
                <strong>还没有计算周期现金收益</strong>
                <span>点击“重新计算”，会读取周期内每个模组的日明细并套用激励规则。</span>
              </div>
            ) : null}
          </Panel>

          <Panel
            className="resource-panel"
            hidden={activeSection !== "resources"}
            id="resources"
            eyebrow="Resources"
            title="真实资源列表"
            action={
              <span className="merged-badge">
                <CheckCircle2 size={14} aria-hidden="true" />
                官方接口
              </span>
            }
          >
            {allResources.length ? (
              <div className="resource-table resource-table-scroll">
                {allResources.map((resource) => {
                  const itemId = readString(resource, ["item_id", "itemId"]);
                  return (
                    <div className="resource-row" key={itemId}>
                      <div>
                        <strong>{readString(resource, ["item_name", "itemName"], "未命名资源")}</strong>
                        <span>ID {itemId}</span>
                      </div>
                      <StatusBadge label={readString(resource, ["status"], "未知")} />
                      <small>{readString(resource, ["price_type", "priceType"], "price")}</small>
                      <small>价格 {readString(resource, ["price"], "0")}</small>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="empty-state">
                <PackageCheck size={24} aria-hidden="true" />
                <strong>等待资源接口返回</strong>
                <span>同步成功后只显示您账号下的 PE / PC 资源。</span>
              </div>
            )}
          </Panel>

          <ModuleAnalysisPanel
            active={activeSection === "module-analysis"}
            displayName={displayName}
            displayRatio={displayRatio}
            includeLobby={includeLobby}
          />

          <Panel
            className="analysis-panel"
            hidden={activeSection !== "overview"}
            eyebrow="Misc"
            title="杂项信息"
          >
            <div className="misc-bento-grid">
              <MiscGroupCard title="账号与成长" subtitle="开发者档案">
                <DataRow icon={UsersRound} label="当前账号" value={displayName} />
                <DataRow icon={Star} label="开发者等级" value={developerLevelDisplay} />
                <DataRow icon={WalletCards} label="未提现收入" value={unextractIncome} />
                <DataRow
                  icon={ArrowUpRight}
                  label="升级还需经验值"
                  value={syncData ? formatNumber(upgradeNeedExp) : "--"}
                />
              </MiscGroupCard>
              <MiscGroupCard title="收益速览" subtitle="周期与实时">
                <DataRow icon={Coins} label="当前周期税后预计" value={currentProfitText} />
                <DataRow icon={ShoppingBag} label="待结算税后预计" value={pendingProfitText} />
                <DataRow icon={RefreshCw} label="实时收益合计" value={realtimeCombinedText} />
                {includeLobby ? (
                  <DataRow icon={Coins} label="常规模组" value={realtimeOfficialText} />
                ) : null}
              </MiscGroupCard>
              <MiscGroupCard title="内容与下载" subtitle="模组与分发">
                <DataRow icon={PackageCheck} label="内容总数" value={platformResourceText} />
                <DataRow icon={WalletCards} label="本期有收益模组" value={currentIncomeResourceText} />
                <DataRow icon={Download} label="本月资源下载数" value={formatMaybeNumber(Boolean(syncData && hasThisMonthDownloads), thisMonthDownloads)} />
                <DataRow icon={Download} label="昨日资源下载数" value={formatMaybeNumber(Boolean(syncData && hasYesterdayDownloads), yesterdayDownloads)} />
              </MiscGroupCard>
            </div>
          </Panel>

          {!guestToolsOnly ? (
            <Suspense fallback={null}>
              <SquareRankPanel
                active={activeSection === "overview"}
                ownItemIds={ownItemIds}
                ownItemNames={ownItemNames}
              />
            </Suspense>
          ) : null}

          {!guestToolsOnly ? (
            <CommunityPanel
              active={activeSection === "community"}
              syncData={syncData}
              isSyncing={isCommunitySyncing}
              refreshNonce={communityRefreshNonce}
              onSync={onSync}
            />
          ) : null}

          {!guestToolsOnly && (mountedSections["release-manage"] || activeSection === "release-manage") ? (
            <Suspense fallback={null}>
              <ReleasePanel
                active={activeSection === "release-manage"}
                authorName={displayName}
                handoff={releaseHandoff}
                onClearHandoff={() => setReleaseHandoff(null)}
              />
            </Suspense>
          ) : null}

          {!guestToolsOnly && (mountedSections["lobby-goods"] || activeSection === "lobby-goods") ? (
            <Suspense fallback={null}>
              <LobbyGoodsPanel active={activeSection === "lobby-goods"} />
            </Suspense>
          ) : null}

          {!guestToolsOnly && (mountedSections["work-activity"] || activeSection === "work-activity") ? (
            <Suspense fallback={null}>
              <WorkActivityPanel active={activeSection === "work-activity"} />
            </Suspense>
          ) : null}

          {mountedSections.chunker || activeSection === "chunker" ? (
            <Suspense fallback={null}>
              <ChunkerPanel active={activeSection === "chunker"} />
            </Suspense>
          ) : null}

          {mountedSections.selftest || activeSection === "selftest" ? (
            <Suspense fallback={null}>
              <SelfTestPanel
                active={activeSection === "selftest"}
                onHandOffToRelease={
                  guestToolsOnly
                    ? undefined
                    : (build: SelfTestBuildResult, mode: "update" | "create") => {
                        setReleaseHandoff({ build, mode, nonce: Date.now() });
                        jumpToSection("release-manage");
                      }
                }
              />
            </Suspense>
          ) : null}

          {mountedSections["cube-3d-text"] || activeSection === "cube-3d-text" ? (
            <Suspense fallback={null}>
              <Cube3DTextPanel active={activeSection === "cube-3d-text"} />
            </Suspense>
          ) : null}

          {mountedSections["media-studio"] || activeSection === "media-studio" ? (
            <Suspense fallback={null}>
              <MediaStudioPanel active={activeSection === "media-studio"} />
            </Suspense>
          ) : null}
        </section>
      </section>

      {isMailboxOpen ? (
        <Suspense fallback={null}>
          <MailboxModal
            open={isMailboxOpen}
            onClose={() => setIsMailboxOpen(false)}
            onUnreadCountChange={setMailboxUnreadCount}
          />
        </Suspense>
      ) : null}

      {isAccountCenterOpen ? (
        <Suspense fallback={null}>
          <AccountCenterModal
            open={isAccountCenterOpen}
            onClose={() => setIsAccountCenterOpen(false)}
            displayName={displayName}
            avatarUrl={avatarUrl}
            developerLevelDisplay={developerLevelDisplay}
            savedAccounts={savedAccounts}
            switchingAccountId={switchingAccountId}
            onSwitchSavedAccount={onSwitchSavedAccount}
            onRemoveSavedAccount={onRemoveSavedAccount}
            onAddOtherAccount={() => {
              setIsAccountCenterOpen(false);
              onLogout();
            }}
            onOpenPeriodProfit={() => {
              closePeriodHistory();
              setActiveSection("period-profit");
            }}
          />
        </Suspense>
      ) : null}
    </main>
  );
}
