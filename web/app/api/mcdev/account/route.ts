import {
  asRecord,
  extractData,
  getSessionToken,
  json,
  mcDevGet,
  mcDevPut,
  readNumber,
  readString,
  unauthorized,
} from "../_lib";
import {
  CONTRIBUTION_LEVEL_MAP,
  formatBillType,
  formatPlatformLabel,
  parseIncomeSettlementRows,
  type DeveloperLevelOverview,
  type DeveloperProfileInfo,
  type IncomeSettlementDetail,
  type RuleBreakRecord,
} from "../../../../lib/mcdev-account";

export const dynamic = "force-dynamic";

function isValidId(value: string): boolean {
  return /^[a-zA-Z0-9_-]{1,100}$/.test(value);
}

function parseProfile(userRaw: Record<string, unknown>): DeveloperProfileInfo {
  const billType = readString(userRaw, ["bill_type", "pay_type", "settlement_type"]);
  const unextractRaw = userRaw.unextract_income ?? userRaw.unExtractIncome;
  const unextractIncome =
    typeof unextractRaw === "number" && Number.isFinite(unextractRaw)
      ? `￥${unextractRaw.toFixed(2)}`
      : typeof unextractRaw === "string" && unextractRaw.trim()
        ? unextractRaw.trim()
        : "--";

  return {
    userId: readString(userRaw, ["user_id", "uid", "id"]),
    urs: readString(userRaw, ["urs", "username", "email"]),
    nickname: readString(userRaw, ["nickname", "name", "username"], "已登录开发者"),
    avatarUrl: readString(userRaw, ["headimg", "avatar", "avatar_url", "icon_url"]),
    realName: readString(userRaw, ["real_name", "card_owner"]),
    providerName: readString(userRaw, ["provider_name", "company_name"]),
    mobile: readString(userRaw, ["mobile", "phone"]),
    email: readString(userRaw, ["email", "urs"]),
    qq: readString(userRaw, ["qq"]),
    bank: readString(userRaw, ["bank", "bank_name"]),
    cardNo: readString(userRaw, ["card_no", "bank_card"]),
    cardOwner: readString(userRaw, ["card_owner", "real_name"]),
    billType,
    billTypeLabel: formatBillType(billType),
    isCompany: Boolean(userRaw.is_company || billType === "company_owned"),
    isRealnameVerified: Boolean(
      userRaw.is_unirealname || userRaw.review === "passed" || userRaw.id_no,
    ),
    isBindCardNo: Boolean(userRaw.card_no),
    isOversea: Boolean(userRaw.is_oversea),
    unextractIncome,
    incomeInfoReview: readString(userRaw, ["income_info_review"]),
    companyTax: readString(userRaw, ["company_tax"]),
  };
}

function parseLevel(levelRaw: Record<string, unknown>): DeveloperLevelOverview {
  const netgameEnabled = Boolean(levelRaw.netgame_show_enable);
  const netgameScore = readNumber(levelRaw, ["contribution_netgame_score"]);
  const normalScore = readNumber(levelRaw, ["contribution_score"]);
  const contributionClass = Math.trunc(
    netgameEnabled && netgameScore > normalScore
      ? readNumber(levelRaw, ["contribution_netgame_class"])
      : readNumber(levelRaw, ["contribution_class"]),
  );
  const contrib = CONTRIBUTION_LEVEL_MAP[contributionClass];

  return {
    currentClass: Math.trunc(readNumber(levelRaw, ["current_class"])),
    currentLevel: Math.trunc(readNumber(levelRaw, ["current_level", "level"])),
    totalExp: Math.round(readNumber(levelRaw, ["total_exp", "totalExp"])),
    expCeiling: Math.round(readNumber(levelRaw, ["exp_ceiling", "expCeiling"])),
    creditScore: Math.round(readNumber(levelRaw, ["credit_score"])),
    contributionClass,
    contributionName: contrib?.name || "暂无评级",
    contributionDesc: contrib?.desc || "",
    contributionScore: Math.max(normalScore, netgameEnabled ? netgameScore : 0),
  };
}

function stripRuleHtml(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/p>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function formatRuleBreakStatus(status: string): string {
  const s = status.trim().toLowerCase();
  if (s === "active") return "生效中";
  if (s === "expire" || s === "expired") return "已过期";
  return status.trim();
}

function parseRuleBreaks(raw: unknown): RuleBreakRecord[] {
  const data = extractData(raw);
  const rec = asRecord(data);
  const list = Array.isArray(data)
    ? data
    : Array.isArray(rec.data)
      ? rec.data
      : Array.isArray(rec.items)
        ? rec.items
        : Array.isArray(rec.records)
          ? rec.records
          : [];
  return list
    .map((entry, idx): RuleBreakRecord | null => {
      const r = asRecord(entry);
      const rawDesc = readString(r, [
        "rule_break_description",
        "reason",
        "rule_name",
        "desc",
        "detail",
        "content",
      ]);
      const reason = stripRuleHtml(rawDesc);
      const levelClass = readString(r, ["rule_break_class", "level_class"]);
      if (!reason && !levelClass) return null;
      return {
        id: readString(r, ["id", "_id"]) || String(idx),
        reason: reason || levelClass,
        levelClass,
        statusLabel: formatRuleBreakStatus(readString(r, ["status"])),
        score: readNumber(r, ["deduct_score", "score", "credit_change"]),
        time: readString(r, ["date", "create_time", "op_time", "time"]),
        itemName: readString(r, ["item_name", "res_name"]),
      };
    })
    .filter((v): v is RuleBreakRecord => Boolean(v));
}

export async function GET(request: Request) {
  const token = getSessionToken(request);
  if (!token) return unauthorized();

  const url = new URL(request.url);
  const action = (url.searchParams.get("action") || "overview").trim();

  if (action === "overview") {
    const [userRes, levelRes, incomesRes, ruleBreakRes] = await Promise.all([
      mcDevGet(token, "users/me"),
      mcDevGet(token, "new_level"),
      mcDevGet(token, "incomes", { platform: "all", start: 0, span: 60 }),
      mcDevGet(token, "new_level/rule_break/", { start: 0, span: 20 }, { timeoutMs: 8_000, noRetry: true }),
    ]);

    if (!userRes.ok) {
      return json(
        { ok: false, error: userRes.error || "获取开发者账号信息失败" },
        { status: userRes.status === 401 ? 401 : 502 },
      );
    }

    const userRaw = asRecord(extractData(userRes.data));
    const levelRaw = asRecord(extractData(levelRes.data));
    const incomesData = asRecord(extractData(incomesRes.data));
    const rawIncomes = Array.isArray(incomesData.incomes)
      ? incomesData.incomes
      : Array.isArray(incomesData.data)
        ? incomesData.data
        : Array.isArray(incomesData.items)
          ? incomesData.items
          : [];

    const profile = parseProfile(userRaw);
    const level = parseLevel(levelRaw);
    const settlements = parseIncomeSettlementRows(rawIncomes);
    const ruleBreaks = ruleBreakRes.ok ? parseRuleBreaks(ruleBreakRes.data) : [];

    return json({
      ok: true,
      profile,
      level,
      settlements,
      incomesError: incomesRes.ok ? "" : incomesRes.error || "暂未能读取官方结算账单",
      ruleBreaks,
    });
  }

  if (action === "income_detail") {
    const incomeId = (url.searchParams.get("incomeId") || "").trim();
    if (!incomeId || !isValidId(incomeId)) {
      return json({ ok: false, error: "缺少有效的结算单 ID" }, { status: 400 });
    }

    const res = await mcDevGet(token, `incomes/${incomeId}`);
    if (!res.ok) {
      return json(
        { ok: false, error: res.error || "获取结算单明细失败" },
        { status: res.status === 401 ? 401 : 502 },
      );
    }

    const rec = asRecord(extractData(res.data));
    const platform = readString(rec, ["platform", "category"]) || "pe";
    const taxIncome = readNumber(rec, ["tax_income"]);
    const correctTaxIncome = readNumber(rec, ["correct_tax_income"]);
    const income = readNumber(rec, ["income"]);
    const detail: IncomeSettlementDetail = {
      incomeId,
      dataMonth: readString(rec, ["data_month", "month"], "--"),
      platform,
      platformLabel: formatPlatformLabel(platform),
      totalDiamond: Math.round(readNumber(rec, ["total_diamond", "diamond"])),
      developerShare: readNumber(rec, ["developer_share"]),
      income,
      tax: readNumber(rec, ["tax"]),
      taxIncome,
      correctTaxIncome,
      actualIncome: correctTaxIncome || taxIncome || income,
      incentive: readNumber(rec, ["incentive", "incentive_money", "bonus"]),
      punishFee: readNumber(rec, ["pay_punish_fee", "total_punish_fee", "punish_fee"]),
      playPlanIncome: readNumber(rec, ["play_plan_income"]),
      status: readString(rec, ["status"]) || "init",
      settleStatus: Math.trunc(readNumber(rec, ["settle_status"])),
      applyTime: readString(rec, ["apply_time"]),
      failReason: readString(rec, ["fail_reason"]),
      needPutInvoice: Boolean(rec.needPutInvoice || rec.need_put_invoice),
      techServiceFee: readNumber(rec, ["tech_service_fee"]),
      subsidy: readNumber(rec, ["subsidy", "allowance"]),
      exchangeRate: readNumber(rec, ["exchange_rate"]),
      bank: readString(rec, ["bank", "bank_name"]),
      cardNo: readString(rec, ["card_no"]),
      realName: readString(rec, ["real_name"]),
      providerName: readString(rec, ["provider_name"]),
      billType: formatBillType(readString(rec, ["type", "bill_type"])),
    };

    return json({ ok: true, detail });
  }

  return json({ ok: false, error: `不支持的查询动作：${action}` }, { status: 400 });
}

export async function POST(request: Request) {
  const token = getSessionToken(request);
  if (!token) return unauthorized();

  let body: Record<string, unknown>;
  try {
    body = asRecord(await request.json());
  } catch {
    return json({ ok: false, error: "请求体不是有效的 JSON" }, { status: 400 });
  }

  const action = String(body.action || "").trim();
  const incomeId = String(body.incomeId || "").trim();
  if (!incomeId || !isValidId(incomeId)) {
    return json({ ok: false, error: "缺少有效的结算单 ID" }, { status: 400 });
  }

  if (action === "apply_settlement") {
    const res = await mcDevPut(token, "incomes/apply", { income_id: [incomeId] });
    if (!res.ok) {
      return json(
        { ok: false, error: res.error || "提交结算申请失败" },
        { status: res.status === 401 ? 401 : 400 },
      );
    }
    return json({ ok: true });
  }

  if (action === "appeal_settlement") {
    const reason = String(body.reason || "").trim();
    const detail = String(body.detail || "").trim();
    if (!reason || !detail) {
      return json({ ok: false, error: "请选择申诉原因并填写详细描述" }, { status: 400 });
    }
    const res = await mcDevPut(token, `incomes/${incomeId}/appeal`, { reason, detail });
    if (!res.ok) {
      return json(
        { ok: false, error: res.error || "提交结算申诉失败" },
        { status: res.status === 401 ? 401 : 400 },
      );
    }
    return json({ ok: true });
  }

  return json({ ok: false, error: `不支持的操作：${action}` }, { status: 400 });
}
