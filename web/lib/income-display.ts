export const INCOME_DISPLAY_RATIO_KEY = "luoyue-income-display-ratio";
export const DEFAULT_INCOME_DISPLAY_RATIO = 0.33;

export const INCLUDE_LOBBY_STATS_KEY = "luoyue-include-lobby-stats";
export const DEFAULT_INCLUDE_LOBBY_STATS = false;

export function parseIncludeLobbyStats(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "1" || normalized === "true" || normalized === "on") return true;
    if (normalized === "0" || normalized === "false" || normalized === "off") return false;
  }
  return null;
}

export function readIncludeLobbyStats(storage: Pick<Storage, "getItem">): boolean {
  try {
    return parseIncludeLobbyStats(storage.getItem(INCLUDE_LOBBY_STATS_KEY)) ?? DEFAULT_INCLUDE_LOBBY_STATS;
  } catch {
    return DEFAULT_INCLUDE_LOBBY_STATS;
  }
}

export function parseIncomeDisplayRatio(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const ratio = Number(value);
  return Number.isFinite(ratio) && ratio >= 0 && ratio <= 1 ? ratio : null;
}

export function readIncomeDisplayRatio(storage: Pick<Storage, "getItem">): number {
  try {
    return parseIncomeDisplayRatio(storage.getItem(INCOME_DISPLAY_RATIO_KEY)) ?? DEFAULT_INCOME_DISPLAY_RATIO;
  } catch {
    return DEFAULT_INCOME_DISPLAY_RATIO;
  }
}

export function displayCash(diamonds: number, ratio: number): number {
  return diamonds * 0.01 * ratio;
}

type DisplayIncomeItem = {
  diamonds: number;
  income: number;
  orderItems?: Array<{ diamonds: number; income: number }>;
};

type DisplayIncomePayload = {
  totalDiamonds: number;
  totalIncome: number;
  resourceTotalDiamonds?: number;
  lobbyTotalDiamonds?: number;
  items: DisplayIncomeItem[];
};

// Derive a display copy so the underlying settlement data is never rewritten.
export function applyIncomeDisplayRatio<T extends DisplayIncomePayload>(data: T, ratio: number): T {
  const lobbyDiamonds = data.lobbyTotalDiamonds ?? 0;
  const resourceDiamonds = data.resourceTotalDiamonds ?? Math.max(0, data.totalDiamonds - lobbyDiamonds);
  return {
    ...data,
    totalIncome: displayCash(data.totalDiamonds, ratio),
    resourceTotalIncome: displayCash(resourceDiamonds, ratio),
    lobbyTotalIncome: displayCash(lobbyDiamonds, ratio),
    items: data.items.map((item) => ({
      ...item,
      income: displayCash(item.diamonds, ratio),
      orderItems: item.orderItems?.map((order) => ({
        ...order,
        income: displayCash(order.diamonds, ratio),
      })),
    })),
  };
}

type LobbyPeriodModule = {
  source?: "resource" | "lobby";
  flowDiamonds: number;
  flowIncome: number;
  totalIncome: number;
};

type LobbyPeriod = {
  totals: { flowIncome: number; totalIncome: number; netIncome: number };
  modules: LobbyPeriodModule[];
};

export function applyPeriodLobbyRatio<T extends LobbyPeriod>(period: T, ratio: number): T {
  let incomeDelta = 0;
  let flowDelta = 0;
  const modules = period.modules.map((module) => {
    if (module.source !== "lobby") return module;
    const income = displayCash(module.flowDiamonds, ratio);
    incomeDelta += income - module.totalIncome;
    flowDelta += income - module.flowIncome;
    return { ...module, flowIncome: income, totalIncome: income, netIncome: income, tax: 0 };
  });
  return {
    ...period,
    totals: {
      ...period.totals,
      flowIncome: period.totals.flowIncome + flowDelta,
      totalIncome: period.totals.totalIncome + incomeDelta,
      netIncome: period.totals.netIncome + incomeDelta,
    },
    modules,
  };
}

type LobbyAnalysisItem = {
  source: "resource" | "lobby";
  totalDiamonds: number;
  totalIncome: number;
  days: Array<{ diamonds: number; income: number }>;
};

export function applyAnalysisLobbyRatio<T extends LobbyAnalysisItem>(item: T, ratio: number): T {
  if (item.source !== "lobby") return item;
  return {
    ...item,
    totalIncome: displayCash(item.totalDiamonds, ratio),
    days: item.days.map((day) => ({ ...day, income: displayCash(day.diamonds, ratio) })),
  };
}

export function filterRealtimeWithoutLobby<
  T extends {
    totalDiamonds: number;
    totalIncome: number;
    totalPoints?: number;
    orderCount?: number;
    incomeResourceCount?: number;
    resourceTotalDiamonds?: number;
    resourceTotalIncome?: number;
    lobbyTotalDiamonds?: number;
    lobbyTotalIncome?: number;
    items: Array<{ source?: "resource" | "lobby"; diamonds: number; points?: number; income: number; orders?: number; ok?: boolean }>;
  },
>(data: T): T {
  const items = data.items.filter((item) => item.source !== "lobby");
  const okItems = items.filter((item) => item.ok !== false && item.diamonds > 0);
  const resourceTotalDiamonds =
    typeof data.resourceTotalDiamonds === "number"
      ? data.resourceTotalDiamonds
      : okItems.reduce((sum, item) => sum + item.diamonds, 0);
  const resourceTotalIncome =
    typeof data.resourceTotalIncome === "number"
      ? data.resourceTotalIncome
      : okItems.reduce((sum, item) => sum + item.income, 0);
  const totalPoints = okItems.reduce((sum, item) => sum + (item.points ?? 0), 0);
  const orderCount = okItems.reduce((sum, item) => sum + (item.orders ?? 0), 0);

  return {
    ...data,
    totalDiamonds: resourceTotalDiamonds,
    totalIncome: resourceTotalIncome,
    totalPoints: typeof data.totalPoints === "number" ? totalPoints : data.totalPoints,
    orderCount: typeof data.orderCount === "number" ? orderCount : data.orderCount,
    incomeResourceCount:
      typeof data.incomeResourceCount === "number" ? okItems.length : data.incomeResourceCount,
    resourceTotalDiamonds,
    resourceTotalIncome,
    lobbyTotalDiamonds: 0,
    lobbyTotalIncome: 0,
    items,
  };
}

export function filterPeriodWithoutLobby<
  T extends {
    totals: {
      flowDiamonds: number;
      flowIncome: number;
      totalIncome: number;
      netIncome: number;
      incomeResourceCount: number;
    };
    modules: Array<{
      source?: "resource" | "lobby";
      flowDiamonds: number;
      flowIncome: number;
      totalIncome: number;
      netIncome?: number;
    }>;
  },
>(period: T): T {
  let removedDiamonds = 0;
  let removedFlowIncome = 0;
  let removedTotalIncome = 0;
  let removedNetIncome = 0;
  let removedCount = 0;

  const modules = period.modules.filter((module) => {
    if (module.source !== "lobby") return true;
    removedDiamonds += module.flowDiamonds;
    removedFlowIncome += module.flowIncome;
    removedTotalIncome += module.totalIncome;
    removedNetIncome += typeof module.netIncome === "number" ? module.netIncome : module.totalIncome;
    if (module.flowDiamonds > 0) removedCount += 1;
    return false;
  });

  if (!removedDiamonds && !removedTotalIncome && !removedCount && modules.length === period.modules.length) {
    return period;
  }

  return {
    ...period,
    totals: {
      ...period.totals,
      flowDiamonds: Math.max(0, period.totals.flowDiamonds - removedDiamonds),
      flowIncome: Math.max(0, period.totals.flowIncome - removedFlowIncome),
      totalIncome: Math.max(0, period.totals.totalIncome - removedTotalIncome),
      netIncome: Math.max(0, period.totals.netIncome - removedNetIncome),
      incomeResourceCount: Math.max(0, period.totals.incomeResourceCount - removedCount),
    },
    modules,
  };
}
