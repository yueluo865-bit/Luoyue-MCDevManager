export interface DeveloperProfileInfo {
  userId: string;
  urs: string;
  nickname: string;
  avatarUrl: string;
  realName: string;
  providerName: string;
  mobile: string;
  email: string;
  qq: string;
  bank: string;
  cardNo: string;
  cardOwner: string;
  billType: string;
  billTypeLabel: string;
  isCompany: boolean;
  isRealnameVerified: boolean;
  isBindCardNo: boolean;
  isOversea: boolean;
  unextractIncome: string;
  incomeInfoReview: string;
  companyTax: string;
}

export interface DeveloperLevelOverview {
  currentClass: number;
  currentLevel: number;
  totalExp: number;
  expCeiling: number;
  creditScore: number;
  contributionClass: number;
  contributionName: string;
  contributionDesc: string;
  contributionScore: number;
}

export interface IncomeSettlementRow {
  incomeId: string;
  dataMonth: string;
  platform: "pe" | "pc" | "overseas" | string;
  platformLabel: string;
  totalDiamond: number;
  developerShare: number;
  income: number;
  tax: number;
  taxIncome: number;
  correctTaxIncome: number;
  actualIncome: number;
  incentive: number;
  punishFee: number;
  playPlanIncome: number;
  status: string;
  settleStatus: number;
  applyTime: string;
  failReason: string;
  needPutInvoice: boolean;
}

export interface IncomeSettlementDetail extends IncomeSettlementRow {
  techServiceFee: number;
  subsidy: number;
  exchangeRate: number;
  bank: string;
  cardNo: string;
  realName: string;
  providerName: string;
  billType: string;
}

export interface RuleBreakRecord {
  id: string;
  reason: string;
  levelClass: string;
  statusLabel: string;
  score: number;
  time: string;
  itemName: string;
}

export const BILL_TYPE_LABELS: Record<string, string> = {
  individual_withhold: "个人开发者代扣代缴",
  individual_owned: "个人开发者自备税票",
  company_owned: "公司开发者自备税票",
  withhold: "代扣代缴",
  owned: "自备税票",
};

export const CONTRIBUTION_LEVEL_MAP: Record<number, { name: string; desc: string }> = {
  1: { name: "一览众山小", desc: "你已经拥有 MC 头部开发者的实力，继续给玩家创造更好的世界吧！" },
  2: { name: "起飞时刻", desc: "越来越多玩家喜欢你的作品，距离起飞可能只有一步之遥！" },
  3: { name: "奋斗老铁", desc: "你的成绩已经超过一半的开发者，加油你是最棒的！" },
  4: { name: "闲鱼潜水", desc: "开始有玩家下载与购买你的作品，继续打磨作品吧！" },
  5: { name: "躺平的村民", desc: "加把劲，持续更新与优化作品可以显著提升贡献度。" },
};

export const APPEAL_REASONS: string[] = ["流水异常", "卡号错误", "开户银行修改"];

export function formatBillType(billType: string): string {
  const key = String(billType || "").trim();
  return BILL_TYPE_LABELS[key] || key || "未配置";
}

export function maskSensitiveValue(value: string, visibleHead = 4, visibleTail = 4): string {
  const s = String(value || "").trim();
  if (!s) return "--";
  if (s.length <= visibleHead + visibleTail) {
    if (s.length <= 2) return `${s[0]}*`;
    return `${s.slice(0, 1)}${"*".repeat(s.length - 2)}${s.slice(-1)}`;
  }
  return `${s.slice(0, visibleHead)}${"*".repeat(Math.min(8, s.length - visibleHead - visibleTail))}${s.slice(-visibleTail)}`;
}

export function getIncomeSettlementStatusMeta(status: string): {
  label: string;
  tone: "ok" | "info" | "warn" | "danger" | "muted";
} {
  switch (String(status || "").trim()) {
    case "pay_success":
      return { label: "已打款", tone: "ok" };
    case "applying":
      return { label: "结算中", tone: "info" };
    case "init":
      return { label: "未结算", tone: "muted" };
    case "need_modify":
      return { label: "结算信息待更正", tone: "warn" };
    case "fail":
      return { label: "结算失败", tone: "danger" };
    case "pay_fail":
      return { label: "打款失败", tone: "danger" };
    default:
      return { label: status || "未知状态", tone: "muted" };
  }
}

export function buildSettlementSteps(
  settleStatus: number,
  status: string,
): Array<{ label: string; state: "done" | "current" | "error" | "pending" }> {
  const isError = settleStatus === 6 || settleStatus === 7 || status === "fail" || status === "pay_fail";
  if (isError) {
    return [
      { label: "开始结算", state: "done" },
      { label: "财务审核", state: settleStatus === 6 ? "error" : "done" },
      { label: "打款中", state: settleStatus === 6 ? "pending" : "done" },
      { label: settleStatus === 6 ? "审核未通过" : "打款失败", state: "error" },
    ];
  }
  if (status === "pay_success" || settleStatus >= 4) {
    return [
      { label: "开始结算", state: "done" },
      { label: "财务审核", state: "done" },
      { label: "打款中", state: "done" },
      { label: "已打款", state: "done" },
    ];
  }
  const activeStep =
    settleStatus > 0 ? settleStatus : status === "applying" ? 2 : 0;
  const labels = ["开始结算", "财务审核", "打款中", "已打款"];
  return labels.map((label, idx) => {
    const stepNo = idx + 1;
    if (activeStep === 0) return { label, state: "pending" };
    if (stepNo < activeStep) return { label, state: "done" };
    if (stepNo === activeStep) return { label, state: "current" };
    return { label, state: "pending" };
  });
}

function asObj(val: unknown): Record<string, unknown> {
  return val && typeof val === "object" && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : {};
}

function readStr(rec: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = rec[k];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return "";
}

function readNum(rec: Record<string, unknown>, keys: string[]): number {
  for (const k of keys) {
    const v = rec[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  }
  return 0;
}

export function formatPlatformLabel(platform: string): string {
  const p = String(platform || "").trim().toLowerCase();
  if (p === "pe") return "手游 PE";
  if (p === "pc" || p === "comp" || p === "multi") return "端游 PC";
  if (p === "overseas") return "海外版";
  return platform || "综合";
}

export function parseIncomeSettlementRows(rawList: unknown[]): IncomeSettlementRow[] {
  const rows: IncomeSettlementRow[] = [];
  for (const entry of rawList) {
    const rec = asObj(entry);
    const incomeId = readStr(rec, ["_id", "income_id", "id"]);
    const dataMonth = readStr(rec, ["data_month", "month"]);
    if (!incomeId && !dataMonth) continue;

    const platform = readStr(rec, ["platform"]) || "pe";
    const taxIncome = readNum(rec, ["tax_income"]);
    const correctTaxIncome = readNum(rec, ["correct_tax_income"]);
    const income = readNum(rec, ["income", "current_month_income", "total_income"]);
    const actualIncome = correctTaxIncome || taxIncome || income;

    rows.push({
      incomeId,
      dataMonth: dataMonth || "--",
      platform,
      platformLabel: formatPlatformLabel(platform),
      totalDiamond: Math.round(readNum(rec, ["total_diamond", "diamond"])),
      developerShare: readNum(rec, ["developer_share"]),
      income,
      tax: readNum(rec, ["tax"]),
      taxIncome,
      correctTaxIncome,
      actualIncome,
      incentive: readNum(rec, ["incentive", "incentive_money", "bonus", "subsidy"]),
      punishFee: readNum(rec, ["pay_punish_fee", "total_punish_fee", "punish_fee"]),
      playPlanIncome: readNum(rec, ["play_plan_income", "pe_play_plan_income"]),
      status: readStr(rec, ["status"]) || "init",
      settleStatus: Math.trunc(readNum(rec, ["settle_status"])),
      applyTime: readStr(rec, ["apply_time", "apply_settle_time"]),
      failReason: readStr(rec, ["fail_reason"]),
      needPutInvoice: Boolean(rec.needPutInvoice || rec.need_put_invoice),
    });
  }

  return rows.sort((a, b) => {
    const cmp = b.dataMonth.localeCompare(a.dataMonth);
    if (cmp !== 0) return cmp;
    return a.platform.localeCompare(b.platform);
  });
}
