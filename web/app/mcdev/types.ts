import type { LucideIcon } from "lucide-react";
import { Activity, Coins, Download, ShoppingBag, Timer, UserPlus, WalletCards } from "lucide-react";

export type ApiResult = {
  ok: boolean;
  endpoint: string;
  status: number;
  data?: unknown;
  error?: string;
};

export type SettlementPeriod = {
  start: string;
  end: string;
  formula: string;
  rate: number;
};

export type SyncPayload = {
  ok: boolean;
  settlement: SettlementPeriod;
  endpoints: Record<string, ApiResult>;
};

export type RealtimePayload = {
  ok: boolean;
  settlement: SettlementPeriod;
  checkDay: string;
  timeRange?: {
    beginTime: string;
    endTime: string;
  };
  totalDiamonds: number;
  totalPoints: number;
  totalIncome: number;
  orderCount: number;
  resourceTotalDiamonds?: number;
  resourceTotalPoints?: number;
  resourceTotalIncome?: number;
  resourceOrderCount?: number;
  lobbyTotalDiamonds?: number;
  lobbyTotalPoints?: number;
  lobbyTotalIncome?: number;
  lobbyOrderCount?: number;
  resourceCount: number;
  incomeResourceCount: number;
  failedResourceCount: number;
  partial: boolean;
  items: RealtimeIncomeItem[];
};

export type RealtimeIncomeItem = {
  itemId: string;
  itemName: string;
  platform: string;
  source?: "resource" | "lobby";
  sourceLabel?: string;
  diamonds: number;
  points: number;
  income: number;
  orders: number;
  ok: boolean;
  error?: string;
  orderItems?: RealtimeOrderItem[];
};

export type RealtimeOrderItem = {
  orderId: string;
  playerId: string;
  productName: string;
  diamonds: number;
  income: number;
  time: string;
  timestamp: number;
};

export type PeriodProfitPayload = {
  ok: boolean;
  settlement: SettlementPeriod;
  dateRange?: {
    startYmd: string;
    endYmd: string;
  };
  currentMonthLobbyDiamonds?: number;
  currentMonthLobbyIncome?: number;
  currentMonthLobbyAvailable?: boolean;
  lastMonthLobbyDiamonds?: number;
  lastMonthLobbyIncome?: number;
  lastMonthLobbyAvailable?: boolean;
  totals?: PeriodProfitTotals;
  modules: PeriodProfitModule[];
  periods?: PeriodProfitPeriod[];
  partial: boolean;
};

export type PeriodProfitTotals = {
  flowDiamonds: number;
  flowIncome: number;
  developerShare: number;
  baseShare: number;
  shareReturn: number;
  moduleIncentive: number;
  flowIncentive: number;
  totalIncome: number;
  tax: number;
  netIncome: number;
  subsidyPercent: number;
  resourceCount: number;
  incomeResourceCount: number;
};

export type PeriodProfitModule = {
  itemId: string;
  itemName: string;
  platform: string;
  source?: "resource" | "lobby";
  sourceLabel?: string;
  flowDiamonds: number;
  flowIncome: number;
  baseShare: number;
  shareReturn: number;
  developerShare: number;
  moduleIncentive: number;
  totalIncome: number;
  days: number | null;
  ok: boolean;
  error?: string;
};

export type PeriodProfitPeriod = {
  key: string;
  label: string;
  status: "pending-settlement" | "current" | "historical";
  start: string;
  end: string;
  queryEnd: string;
  settlementDate: string;
  dateRange: {
    startYmd: string;
    endYmd: string;
  };
  totals: PeriodProfitTotals;
  modules: PeriodProfitModule[];
  partial: boolean;
};

export type HistoricalPeriodOption = Omit<PeriodProfitPeriod, "totals" | "modules" | "partial">;

export type ModuleAnalysisPayload = {
  ok: boolean;
  startDate: string;
  endDate: string;
  days: string[];
  series: ModuleAnalysisItem[];
  partial: boolean;
  resourceCount: number;
  lobbyCount: number;
};

export type ModuleAnalysisItem = {
  key: string;
  itemId: string;
  itemName: string;
  platform: string;
  source: "resource" | "lobby";
  sourceLabel: string;
  hasDownloads: boolean;
  totalDownloads: number | null;
  totalDiamonds: number;
  totalIncome: number;
  totalOrders: number;
  totalPurchases: number | null;
  averageActiveUsers: number | null;
  totalFans: number | null;
  averagePlayTimeMinutes: number | null;
  averageRating: number | null;
  peerAverages: AnalysisPeerMetrics;
  passRatios: AnalysisPeerMetrics;
  daysWithIncome: number;
  days: ModuleAnalysisDay[];
  ok: boolean;
  error?: string;
};

export type ModuleAnalysisDay = {
  date: string;
  downloads: number | null;
  diamonds: number;
  income: number;
  orders: number;
  purchases: number | null;
  activeUsers: number | null;
  fans: number | null;
  playTimeMinutes: number | null;
  peer: AnalysisPeerMetrics;
};

export type AnalysisMetric =
  | "downloads"
  | "diamonds"
  | "income"
  | "purchases"
  | "activeUsers"
  | "fans"
  | "playTimeMinutes";

export type AnalysisPeerMetrics = Partial<Record<AnalysisMetric, number | null>>;

export type SessionUser = Record<string, unknown>;

export type IntegrationEndpoint = {
  label: string;
  path: string;
  method: "GET" | "POST" | "PUT";
};

export type StatusTileProps = {
  icon: LucideIcon;
  title: string;
  text: string;
};

export type SidebarWeather = {
  city: string;
  province?: string;
  condition: string;
  temperature?: number;
  status: "loading" | "ready" | "blocked" | "error";
};

export const DIAMOND_TO_CASH_RATE = 0.01 * 0.34;
export const settlementFormula = "钻石数 × 0.01 × 0.34";
export const MC_LAUNCHER_ORIGIN = "https://mc-launcher.webapp.163.com/";

export const overviewKeys = {
  thisMonthDiamond: ["this_month_diamond", "thisMonthDiamond"],
  lastMonthDiamond: ["last_month_diamond", "lastMonthDiamond"],
  yesterdayDiamond: ["yesterday_diamond", "yesterdayDiamond"],
  days14AverageDiamond: ["days_14_average_diamond", "days14AverageDiamond"],
  thisMonthDownload: ["this_month_download", "thisMonthDownload"],
  yesterdayDownload: ["yesterday_download", "yesterdayDownload"],
};

export const integrationEndpoints: IntegrationEndpoint[] = [
  { label: "Cookie 校验", path: "users/me", method: "GET" },
  { label: "总览数据", path: "data_analysis/overview", method: "GET" },
  { label: "结算收益", path: "incomes", method: "GET" },
  {
    label: "实时收益",
    path: "items/categories/{platform}/{iid}/incomes/",
    method: "GET",
  },
  { label: "资源列表", path: "items/categories/{platform}", method: "GET" },
  { label: "评论列表", path: "items/comment/pe/", method: "GET" },
  { label: "反馈列表", path: "items/feedback/pe/", method: "GET" },
  { label: "邮箱未读", path: "mailbox/unread/count", method: "GET" },
  { label: "密码登录初始化", path: "dl/zj/mail/ini", method: "POST" },
  { label: "密码登录票据", path: "dl/zj/mail/l", method: "POST" },
];


export const analysisMetricOptions: Array<{
  key: AnalysisMetric;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  supportsLobby: boolean;
  color: string;
}> = [
  { key: "diamonds", label: "钻石收益", shortLabel: "钻石", icon: Coins, supportsLobby: true, color: "#168737" },
  { key: "income", label: "预计金额", shortLabel: "金额", icon: WalletCards, supportsLobby: true, color: "#c95b3c" },
  { key: "downloads", label: "新增下载", shortLabel: "下载", icon: Download, supportsLobby: false, color: "#14829a" },
  { key: "purchases", label: "新增购买", shortLabel: "购买", icon: ShoppingBag, supportsLobby: false, color: "#a56a09" },
  { key: "activeUsers", label: "日活", shortLabel: "日活", icon: Activity, supportsLobby: false, color: "#5b4bb7" },
  { key: "fans", label: "新增粉丝", shortLabel: "粉丝", icon: UserPlus, supportsLobby: false, color: "#0f9279" },
  { key: "playTimeMinutes", label: "人均游玩时间", shortLabel: "时长", icon: Timer, supportsLobby: false, color: "#536171" },
];

export const analysisLineColors = [
  "#168737",
  "#5b4bb7",
  "#c95b3c",
  "#14829a",
  "#a56a09",
  "#0f9279",
  "#7a5167",
  "#3867a8",
  "#b74670",
  "#5f7d2c",
  "#8a5f36",
  "#72539a",
];


export type PeriodProfitPdfModule = PeriodProfitModule & { netIncome: number; tax: number };
export const LOCAL_SESSION_HINT_KEY = "luoyue_mcdevmanager_had_session";
