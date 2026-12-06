"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  Award,
  BadgeCheck,
  Building2,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  FileWarning,
  Loader2,
  LogOut,
  RefreshCw,
  Send,
  ShieldCheck,
  UserPlus,
  UserRound,
  WalletCards,
  X,
} from "lucide-react";
import {
  formatAccountSubtitle,
  formatRelativeLoginTime,
  type SavedAccountSummary,
} from "../../lib/saved-accounts";
import { AccountHistoryAvatar } from "./auth-gate";
import {
  APPEAL_REASONS,
  buildSettlementSteps,
  getIncomeSettlementStatusMeta,
  maskSensitiveValue,
  type DeveloperLevelOverview,
  type DeveloperProfileInfo,
  type IncomeSettlementDetail,
  type IncomeSettlementRow,
  type RuleBreakRecord,
} from "../../lib/mcdev-account";
import { formatMoney, formatNumber } from "../mcdev/formatters";

interface AccountCenterModalProps {
  open: boolean;
  onClose: () => void;
  displayName: string;
  avatarUrl: string;
  developerLevelDisplay: string;
  savedAccounts?: SavedAccountSummary[];
  switchingAccountId?: string | null;
  onSwitchSavedAccount?: (account: SavedAccountSummary) => Promise<{ ok: boolean; error?: string }>;
  onRemoveSavedAccount?: (account: SavedAccountSummary) => Promise<void>;
  onAddOtherAccount?: () => void;
  onOpenPeriodProfit?: () => void;
}

type AccountTab = "profile" | "settlements" | "level";

export function AccountCenterModal({
  open,
  onClose,
  displayName,
  avatarUrl,
  developerLevelDisplay,
  savedAccounts = [],
  switchingAccountId = null,
  onSwitchSavedAccount,
  onRemoveSavedAccount,
  onAddOtherAccount,
  onOpenPeriodProfit,
}: AccountCenterModalProps) {
  const [activeTab, setActiveTab] = useState<AccountTab>("profile");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [incomesError, setIncomesError] = useState("");

  const [profile, setProfile] = useState<DeveloperProfileInfo | null>(null);
  const [level, setLevel] = useState<DeveloperLevelOverview | null>(null);
  const [settlements, setSettlements] = useState<IncomeSettlementRow[]>([]);
  const [ruleBreaks, setRuleBreaks] = useState<RuleBreakRecord[]>([]);

  const [revealSensitive, setRevealSensitive] = useState(false);
  const [platformFilter, setPlatformFilter] = useState<"all" | "pe" | "pc">("all");
  const [toastMsg, setToastMsg] = useState("");

  // Nested settlement detail modal
  const [detailModal, setDetailModal] = useState<{
    loading: boolean;
    detail: IncomeSettlementDetail | null;
    error: string;
    applying: boolean;
  } | null>(null);

  // Nested appeal modal
  const [appealModal, setAppealModal] = useState<{
    row: IncomeSettlementRow;
    reason: string;
    detail: string;
    submitting: boolean;
    error: string;
  } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? "" : prev));
    }, 3200);
  }, []);

  const loadAccountOverview = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/mcdev/account?action=overview", {
        credentials: "same-origin",
      });
      const payload = (await res.json()) as {
        ok?: boolean;
        profile?: DeveloperProfileInfo;
        level?: DeveloperLevelOverview;
        settlements?: IncomeSettlementRow[];
        incomesError?: string;
        ruleBreaks?: RuleBreakRecord[];
        error?: string;
      };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || "加载账号信息失败");
      }
      setProfile(payload.profile || null);
      setLevel(payload.level || null);
      setSettlements(payload.settlements || []);
      setIncomesError(payload.incomesError || "");
      setRuleBreaks(payload.ruleBreaks || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "加载账号信息失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadAccountOverview();
  }, [open, loadAccountOverview]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (appealModal) {
        if (!appealModal.submitting) setAppealModal(null);
        return;
      }
      if (detailModal) {
        if (!detailModal.applying) setDetailModal(null);
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, appealModal, detailModal, onClose]);

  const filteredSettlements = useMemo(() => {
    if (platformFilter === "all") return settlements;
    return settlements.filter((row) =>
      platformFilter === "pe" ? row.platform === "pe" : row.platform !== "pe",
    );
  }, [settlements, platformFilter]);

  const settlementSummary = useMemo(() => {
    let paidCount = 0;
    let pendingCount = 0;
    let paidTotal = 0;
    for (const row of settlements) {
      if (row.status === "pay_success") {
        paidCount += 1;
        paidTotal += row.actualIncome;
      } else if (row.status === "init" || row.status === "applying") {
        pendingCount += 1;
      }
    }
    return { paidCount, pendingCount, paidTotal };
  }, [settlements]);

  async function openSettlementDetail(row: IncomeSettlementRow) {
    setDetailModal({
      loading: true,
      detail: {
        ...row,
        techServiceFee: 0,
        subsidy: 0,
        exchangeRate: 0,
        bank: profile?.bank || "",
        cardNo: profile?.cardNo || "",
        realName: profile?.realName || "",
        providerName: profile?.providerName || "",
        billType: profile?.billTypeLabel || "",
      },
      error: "",
      applying: false,
    });

    if (!row.incomeId) {
      setDetailModal((p) => (p ? { ...p, loading: false } : null));
      return;
    }

    try {
      const res = await fetch(
        `/api/mcdev/account?action=income_detail&incomeId=${encodeURIComponent(row.incomeId)}`,
        { credentials: "same-origin" },
      );
      const payload = (await res.json()) as {
        ok?: boolean;
        detail?: IncomeSettlementDetail;
        error?: string;
      };
      if (!res.ok || !payload.ok || !payload.detail) {
        throw new Error(payload.error || "获取结算单详情失败");
      }
      setDetailModal({ loading: false, detail: payload.detail, error: "", applying: false });
    } catch (err) {
      setDetailModal((p) =>
        p
          ? {
              ...p,
              loading: false,
              error: err instanceof Error ? err.message : "获取结算单详情失败",
            }
          : null,
      );
    }
  }

  async function handleApplySettlement(detail: IncomeSettlementDetail) {
    if (!detail.incomeId) return;
    if (detail.needPutInvoice) {
      showToast("该笔结算单需先上传税票，请在网易开发者官网完成税票上传后提交");
      return;
    }
    if (
      !window.confirm(
        `确认提交 ${detail.dataMonth}（${detail.platformLabel}）结算申请吗？\n实际预计到账：${formatMoney(detail.actualIncome)}`,
      )
    ) {
      return;
    }
    setDetailModal((p) => (p ? { ...p, applying: true, error: "" } : null));
    try {
      const res = await fetch("/api/mcdev/account", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "apply_settlement", incomeId: detail.incomeId }),
        credentials: "same-origin",
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || "提交结算申请失败");
      }
      setDetailModal(null);
      showToast("已成功提交结算请求，请耐心等待财务审核打款");
      await loadAccountOverview();
    } catch (err) {
      setDetailModal((p) =>
        p
          ? {
              ...p,
              applying: false,
              error: err instanceof Error ? err.message : "提交结算申请失败",
            }
          : null,
      );
    }
  }

  async function handleSubmitAppeal() {
    if (!appealModal || appealModal.submitting) return;
    if (appealModal.detail.trim().length < 8) {
      setAppealModal((p) => (p ? { ...p, error: "详细描述至少需要 8 个字符" } : null));
      return;
    }
    setAppealModal((p) => (p ? { ...p, submitting: true, error: "" } : null));
    try {
      const res = await fetch("/api/mcdev/account", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "appeal_settlement",
          incomeId: appealModal.row.incomeId,
          reason: appealModal.reason,
          detail: appealModal.detail.trim(),
        }),
        credentials: "same-origin",
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || "提交申诉失败");
      }
      setAppealModal(null);
      showToast("已提交结算申诉，请关注官方邮件答复");
    } catch (err) {
      setAppealModal((p) =>
        p
          ? {
              ...p,
              submitting: false,
              error: err instanceof Error ? err.message : "提交申诉失败",
            }
          : null,
      );
    }
  }

  if (!open) return null;

  const resolvedAvatar = profile?.avatarUrl || avatarUrl;
  const resolvedName = profile?.nickname || displayName;
  const expPercent =
    level && level.expCeiling > 0
      ? Math.min(100, Math.round((level.totalExp / level.expCeiling) * 100))
      : 0;
  const expRemain =
    level && level.expCeiling > 0 ? Math.max(0, level.expCeiling - level.totalExp) : 0;

  return (
    <>
      <div
        className="mailbox-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="开发者账号与收益结算"
        onClick={(e) => {
          if (e.target === e.currentTarget && !detailModal && !appealModal) onClose();
        }}
      >
        <div className="release-dialog account-center-dialog">
          <header className="release-dialog-head">
            <div className="account-modal-title">
              <div className="account-modal-avatar">
                {resolvedAvatar ? (
                  <img src={resolvedAvatar} alt={resolvedName} referrerPolicy="no-referrer" />
                ) : (
                  resolvedName.slice(0, 2)
                )}
              </div>
              <div>
                <h3>{resolvedName}</h3>
                <small>
                  {developerLevelDisplay}
                  {profile?.urs ? ` · ${profile.urs}` : ""}
                </small>
              </div>
            </div>

            <div className="account-modal-head-actions">
              <button
                type="button"
                className="panel-tool"
                disabled={loading}
                onClick={() => void loadAccountOverview()}
              >
                <RefreshCw size={14} className={loading ? "is-spinning" : ""} aria-hidden="true" />
                刷新
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="关闭账号中心"
                onClick={onClose}
              >
                <X size={16} />
              </button>
            </div>
          </header>

          <div className="account-modal-tabs" role="tablist" aria-label="账号中心分页">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "profile"}
              className={activeTab === "profile" ? "is-active" : ""}
              onClick={() => setActiveTab("profile")}
            >
              <UserRound size={14} aria-hidden="true" />
              个人信息
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "settlements"}
              className={activeTab === "settlements" ? "is-active" : ""}
              onClick={() => setActiveTab("settlements")}
            >
              <WalletCards size={14} aria-hidden="true" />
              收益结算 ({settlements.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "level"}
              className={activeTab === "level" ? "is-active" : ""}
              onClick={() => setActiveTab("level")}
            >
              <Award size={14} aria-hidden="true" />
              等级与信用
            </button>
          </div>

          <div className="release-dialog-body account-modal-body">
            {errorMsg ? (
              <div className="release-error-box">
                <AlertTriangle size={18} aria-hidden="true" />
                <div>
                  <strong>读取账号数据失败</strong>
                  <p>{errorMsg}</p>
                </div>
                <button
                  type="button"
                  className="panel-tool"
                  onClick={() => void loadAccountOverview()}
                >
                  重试
                </button>
              </div>
            ) : loading && !profile ? (
              <div className="release-empty-state">
                <Loader2 size={24} className="is-spinning" aria-hidden="true" />
                <p>正在同步开发者档案与收益结算记录…</p>
              </div>
            ) : activeTab === "profile" && profile ? (
              /* TAB 1: DEVELOPER PROFILE */
              <div className="account-tab-stack">
                <div className="account-balance-banner">
                  <div>
                    <span>未提现收益余额</span>
                    <strong>{profile.unextractIncome}</strong>
                  </div>
                  <div className="account-balance-actions">
                    <button
                      type="button"
                      className="panel-tool primary-tool"
                      onClick={() => setActiveTab("settlements")}
                    >
                      <WalletCards size={14} aria-hidden="true" />
                      查看官方结算账单
                    </button>
                    {onOpenPeriodProfit ? (
                      <button
                        type="button"
                        className="panel-tool"
                        onClick={() => {
                          onClose();
                          onOpenPeriodProfit();
                        }}
                      >
                        周期收益核算
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="account-badges-row">
                  <span
                    className={`release-status-badge ${
                      profile.isRealnameVerified ? "is-ok" : "is-warn"
                    }`}
                  >
                    <ShieldCheck size={12} aria-hidden="true" />
                    {profile.isRealnameVerified ? "已实名认证" : "未实名认证"}
                  </span>
                  <span
                    className={`release-status-badge ${
                      profile.isBindCardNo ? "is-ok" : "is-warn"
                    }`}
                  >
                    <CreditCard size={12} aria-hidden="true" />
                    {profile.isBindCardNo ? "已绑定收款卡" : "未绑定收款卡"}
                  </span>
                  <span className="release-status-badge is-info">
                    <Building2 size={12} aria-hidden="true" />
                    {profile.isCompany ? "企业开发者" : "个人开发者"}
                  </span>
                  {level ? (
                    <span className="release-status-badge is-ok">
                      <BadgeCheck size={12} aria-hidden="true" />
                      信用分 {level.creditScore} 分
                    </span>
                  ) : null}
                  <button
                    type="button"
                    className="panel-tool account-mask-toggle"
                    onClick={() => setRevealSensitive((prev) => !prev)}
                  >
                    {revealSensitive ? <EyeOff size={13} /> : <Eye size={13} />}
                    {revealSensitive ? "脱敏隐藏" : "显示敏感信息"}
                  </button>
                </div>

                {profile.incomeInfoReview === "income_info_reviewing" ||
                profile.incomeInfoReview === "need_update_income_info" ? (
                  <div className="release-error-box">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>
                      {profile.incomeInfoReview === "income_info_reviewing"
                        ? "当前结算信息存在异常，请前往网易开平个人信息页及时更正。"
                        : "当前结算信息变更审核中，请耐心等待。"}
                    </span>
                  </div>
                ) : null}

                <dl className="lobby-detail-grid account-profile-grid">
                  <div>
                    <dt>开发者昵称</dt>
                    <dd>{profile.nickname}</dd>
                  </div>
                  <div>
                    <dt>开发者 ID</dt>
                    <dd>{profile.userId || "--"}</dd>
                  </div>
                  <div>
                    <dt>登录账号 (URS)</dt>
                    <dd>{profile.urs || "--"}</dd>
                  </div>
                  <div>
                    <dt>结算方式</dt>
                    <dd>{profile.billTypeLabel}</dd>
                  </div>
                  <div>
                    <dt>{profile.isCompany ? "企业主体" : "实名姓名"}</dt>
                    <dd>
                      {revealSensitive
                        ? profile.providerName || profile.realName || "--"
                        : maskSensitiveValue(profile.providerName || profile.realName, 1, 1)}
                    </dd>
                  </div>
                  <div>
                    <dt>开户银行</dt>
                    <dd>{profile.bank || "--"}</dd>
                  </div>
                  <div>
                    <dt>收款银行卡号</dt>
                    <dd>
                      {revealSensitive
                        ? profile.cardNo || "--"
                        : maskSensitiveValue(profile.cardNo, 4, 4)}
                    </dd>
                  </div>
                  <div>
                    <dt>绑定手机</dt>
                    <dd>
                      {revealSensitive
                        ? profile.mobile || "--"
                        : maskSensitiveValue(profile.mobile, 3, 4)}
                    </dd>
                  </div>
                  <div>
                    <dt>联系 QQ / 邮箱</dt>
                    <dd>{profile.qq || profile.email || "--"}</dd>
                  </div>
                </dl>

                {onSwitchSavedAccount && (savedAccounts.length > 0 || onAddOtherAccount) ? (
                  <section className="account-switcher-section" aria-label="多账号快速切换">
                    <div className="account-switcher-head">
                      <strong>
                        <ArrowRightLeft size={14} aria-hidden="true" />
                        本机已保存账号
                        {savedAccounts.length > 0 ? (
                          <span className="auth-recent-count">{savedAccounts.length}</span>
                        ) : null}
                      </strong>
                      {onAddOtherAccount ? (
                        <button
                          type="button"
                          className="account-switcher-add-btn"
                          disabled={Boolean(switchingAccountId)}
                          onClick={onAddOtherAccount}
                        >
                          <UserPlus size={13} aria-hidden="true" />
                          登录其他账号
                        </button>
                      ) : null}
                    </div>
                    {savedAccounts.length > 0 ? (
                      <ul className="account-switcher-list">
                        {savedAccounts.map((acc) => {
                          const isCurrent = Boolean(
                            acc.isCurrent ||
                              (profile.userId && acc.userId && acc.userId === profile.userId) ||
                              (profile.urs && acc.urs && acc.urs.toLowerCase() === profile.urs.toLowerCase()),
                          );
                          const isSwitching = switchingAccountId === acc.id;
                          return (
                            <li
                              key={acc.id}
                              className={`account-switcher-item ${isCurrent ? "is-current" : ""} ${acc.expired ? "is-expired" : ""}`}
                            >
                              <AccountHistoryAvatar account={acc} size="sm" />
                              <div className="account-switcher-info">
                                <span className="account-switcher-name">
                                  <strong>{acc.nickname}</strong>
                                  {isCurrent ? (
                                    <em className="auth-recent-badge is-current">当前</em>
                                  ) : acc.expired ? (
                                    <em className="auth-recent-badge is-expired">已过期</em>
                                  ) : null}
                                </span>
                                <small>
                                  {formatAccountSubtitle(acc)}
                                  {acc.lastLoginAt ? ` · ${formatRelativeLoginTime(acc.lastLoginAt)}` : ""}
                                </small>
                              </div>
                              <div className="account-switcher-actions">
                                {isCurrent ? (
                                  onAddOtherAccount ? (
                                    <button
                                      type="button"
                                      className="account-switcher-btn is-subtle"
                                      disabled={Boolean(switchingAccountId)}
                                      onClick={onAddOtherAccount}
                                      title="退出当前账号并返回登录页（保留历史记录）"
                                    >
                                      <LogOut size={12} aria-hidden="true" />
                                      退出
                                    </button>
                                  ) : null
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      className="account-switcher-btn"
                                      disabled={Boolean(switchingAccountId)}
                                      onClick={async () => {
                                        const res = await onSwitchSavedAccount(acc);
                                        if (res.ok) {
                                          onClose();
                                        } else if (res.error) {
                                          showToast(res.error);
                                        }
                                      }}
                                    >
                                      {isSwitching ? (
                                        <Loader2 size={12} className="is-spinning" aria-hidden="true" />
                                      ) : null}
                                      {isSwitching ? "切换中" : acc.expired ? "重试" : "切换"}
                                    </button>
                                    {onRemoveSavedAccount ? (
                                      <button
                                        type="button"
                                        className="auth-recent-remove is-compact"
                                        disabled={Boolean(switchingAccountId)}
                                        aria-label={`移除 ${acc.nickname}`}
                                        title="从历史记录中移除"
                                        onClick={() => void onRemoveSavedAccount(acc)}
                                      >
                                        <X size={13} aria-hidden="true" />
                                      </button>
                                    ) : null}
                                  </>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    ) : null}
                  </section>
                ) : null}
              </div>
            ) : activeTab === "settlements" ? (
              /* TAB 2: OFFICIAL INCOME SETTLEMENTS */
              <div className="account-tab-stack">
                <div className="account-settlement-bar">
                  <div className="release-seg-inline" role="tablist" aria-label="结算平台筛选">
                    {(
                      [
                        { key: "all", label: `全部 (${settlements.length})` },
                        {
                          key: "pe",
                          label: `手游 PE (${settlements.filter((r) => r.platform === "pe").length})`,
                        },
                        {
                          key: "pc",
                          label: `端游 PC (${settlements.filter((r) => r.platform !== "pe").length})`,
                        },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        role="tab"
                        aria-selected={platformFilter === opt.key}
                        className={platformFilter === opt.key ? "is-active" : ""}
                        onClick={() => setPlatformFilter(opt.key)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <div className="account-settlement-summary">
                    <span>
                      已打款 <strong>{settlementSummary.paidCount}</strong> 笔（
                      {formatMoney(settlementSummary.paidTotal)}）
                    </span>
                    {settlementSummary.pendingCount > 0 ? (
                      <span>
                        待结算 / 结算中 <strong>{settlementSummary.pendingCount}</strong> 笔
                      </span>
                    ) : null}
                  </div>
                </div>

                {incomesError ? (
                  <div className="release-error-box">
                    <AlertTriangle size={16} aria-hidden="true" />
                    <span>{incomesError}</span>
                  </div>
                ) : filteredSettlements.length === 0 ? (
                  <div className="release-empty-state">
                    <WalletCards size={24} aria-hidden="true" />
                    <p>暂无官方收益结算账单记录</p>
                  </div>
                ) : (
                  <div className="account-settlement-list">
                    {filteredSettlements.map((row) => {
                      const statusMeta = getIncomeSettlementStatusMeta(row.status);
                      return (
                        <article
                          key={`${row.incomeId || row.dataMonth}-${row.platform}`}
                          className="account-settlement-card"
                        >
                          <div className="account-settlement-main">
                            <div className="account-settlement-head">
                              <strong>{row.dataMonth}</strong>
                              <span className="release-meta-chip">{row.platformLabel}</span>
                              <span className={`release-status-badge is-${statusMeta.tone}`}>
                                {statusMeta.label}
                              </span>
                            </div>
                            <div className="account-settlement-metrics">
                              <span>
                                实际结算 <b>{formatMoney(row.actualIncome)}</b>
                              </span>
                              <span>消耗钻石 {formatNumber(row.totalDiamond)}</span>
                              {row.tax > 0 ? <span>税费 {formatMoney(row.tax)}</span> : null}
                              {row.incentive > 0 ? (
                                <span>激励 {formatMoney(row.incentive)}</span>
                              ) : null}
                              {row.punishFee > 0 ? (
                                <span>扣罚 {formatMoney(row.punishFee)}</span>
                              ) : null}
                            </div>
                            {row.applyTime ? (
                              <small>申请时间：{row.applyTime}</small>
                            ) : null}
                            {row.failReason ? (
                              <small className="is-danger">原因：{row.failReason}</small>
                            ) : null}
                          </div>

                          <div className="account-settlement-actions">
                            <button
                              type="button"
                              className="panel-tool"
                              onClick={() => void openSettlementDetail(row)}
                            >
                              明细 / 进度
                            </button>
                            {row.incomeId ? (
                              <button
                                type="button"
                                className="panel-tool"
                                onClick={() =>
                                  setAppealModal({
                                    row,
                                    reason: APPEAL_REASONS[0],
                                    detail: "",
                                    submitting: false,
                                    error: "",
                                  })
                                }
                              >
                                申诉
                              </button>
                            ) : null}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              /* TAB 3: LEVEL & CREDIT */
              <div className="account-tab-stack">
                {level ? (
                  <>
                    <div className="account-level-card">
                      <div className="account-level-top">
                        <div>
                          <span className="account-level-sub">当前开发者等级</span>
                          <h4>{developerLevelDisplay}</h4>
                        </div>
                        <div className="account-credit-pill">
                          <span>
                            信用分（
                            {level.creditScore >= 12
                              ? "信用极好"
                              : level.creditScore >= 6
                                ? "信用良好"
                                : "信用极差"}
                            ）
                          </span>
                          <strong>{level.creditScore} / 12</strong>
                        </div>
                      </div>

                      <div className="account-exp-bar" aria-label="经验值进度">
                        <div style={{ width: `${expPercent}%` }} />
                      </div>
                      <div className="account-exp-meta">
                        <span>
                          当前经验：{formatNumber(level.totalExp)} /{" "}
                          {formatNumber(level.expCeiling)}
                        </span>
                        <span>距升级还需 {formatNumber(expRemain)} 经验</span>
                      </div>
                    </div>

                    <div className="account-contrib-card">
                      <div>
                        <span>贡献度评级</span>
                        <strong>{level.contributionName}</strong>
                      </div>
                      {level.contributionDesc ? <p>{level.contributionDesc}</p> : null}
                    </div>
                  </>
                ) : null}

                <div className="account-rulebreak-box">
                  <h5>
                    <FileWarning size={15} aria-hidden="true" />
                    违规扣分记录（{ruleBreaks.length}）
                  </h5>
                  {ruleBreaks.length === 0 ? (
                    <p className="account-rulebreak-ok">
                      <CheckCircle2 size={14} aria-hidden="true" />
                      当前账号信用良好，暂无违规扣分记录
                    </p>
                  ) : (
                    <ul className="account-rulebreak-list">
                      {ruleBreaks.map((rb) => (
                        <li key={rb.id}>
                          <div>
                            <strong>
                              {rb.levelClass ? `[${rb.levelClass}] ` : ""}
                              {rb.reason}
                            </strong>
                            <small>
                              {rb.itemName ? `${rb.itemName} · ` : ""}
                              {rb.time || "--"}
                              {rb.statusLabel ? ` · ${rb.statusLabel}` : ""}
                            </small>
                          </div>
                          {rb.score ? <span className="is-danger">{rb.score} 分</span> : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* NESTED: SETTLEMENT DETAIL & STEPPER MODAL */}
      {detailModal?.detail ? (
        <div
          className="mailbox-backdrop is-nested"
          role="dialog"
          aria-modal="true"
          aria-label="收益结算单明细"
          onClick={(e) => {
            if (e.target === e.currentTarget && !detailModal.applying) setDetailModal(null);
          }}
        >
          <div className="release-dialog">
            <header className="release-dialog-head">
              <h3>
                结算明细 · {detailModal.detail.dataMonth}（{detailModal.detail.platformLabel}）
              </h3>
              <button
                type="button"
                className="icon-button"
                disabled={detailModal.applying}
                onClick={() => setDetailModal(null)}
              >
                <X size={16} />
              </button>
            </header>
            <div className="release-dialog-body">
              {detailModal.loading ? (
                <div className="release-empty-state">
                  <Loader2 size={20} className="is-spinning" />
                  <p>正在加载结算明细与打款进度…</p>
                </div>
              ) : (
                <>
                  <div className="account-stepper">
                    {buildSettlementSteps(
                      detailModal.detail.settleStatus,
                      detailModal.detail.status,
                    ).map((step, idx) => (
                      <div key={step.label} className={`account-step is-${step.state}`}>
                        <em>{idx + 1}</em>
                        <span>{step.label}</span>
                      </div>
                    ))}
                  </div>

                  <dl className="lobby-detail-grid">
                    <div>
                      <dt>实际结算收益</dt>
                      <dd>{formatMoney(detailModal.detail.actualIncome)}</dd>
                    </div>
                    <div>
                      <dt>消耗钻石</dt>
                      <dd>{formatNumber(detailModal.detail.totalDiamond)}</dd>
                    </div>
                    <div>
                      <dt>税费</dt>
                      <dd>{formatMoney(detailModal.detail.tax)}</dd>
                    </div>
                    <div>
                      <dt>技术服务费</dt>
                      <dd>{formatMoney(detailModal.detail.techServiceFee)}</dd>
                    </div>
                    <div>
                      <dt>收款银行</dt>
                      <dd>{detailModal.detail.bank || profile?.bank || "--"}</dd>
                    </div>
                    <div>
                      <dt>收款卡号</dt>
                      <dd>
                        {revealSensitive
                          ? detailModal.detail.cardNo || profile?.cardNo || "--"
                          : maskSensitiveValue(detailModal.detail.cardNo || profile?.cardNo || "")}
                      </dd>
                    </div>
                  </dl>

                  {detailModal.detail.failReason ? (
                    <p className="release-form-error">失败原因：{detailModal.detail.failReason}</p>
                  ) : null}
                  {detailModal.error ? (
                    <p className="release-form-error">{detailModal.error}</p>
                  ) : null}

                  <div className="release-dialog-foot">
                    <button
                      type="button"
                      className="panel-tool"
                      disabled={detailModal.applying}
                      onClick={() => setDetailModal(null)}
                    >
                      关闭
                    </button>
                    {detailModal.detail.status === "init" || detailModal.detail.status === "fail" ? (
                      <button
                        type="button"
                        className="panel-tool primary-tool"
                        disabled={detailModal.applying}
                        onClick={() => void handleApplySettlement(detailModal.detail!)}
                      >
                        {detailModal.applying ? (
                          <Loader2 size={14} className="is-spinning" />
                        ) : (
                          <Send size={14} />
                        )}
                        申请结算
                      </button>
                    ) : null}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* NESTED: APPEAL MODAL */}
      {appealModal ? (
        <div
          className="mailbox-backdrop is-nested"
          role="dialog"
          aria-modal="true"
          aria-label="收益结算申诉"
          onClick={(e) => {
            if (e.target === e.currentTarget && !appealModal.submitting) setAppealModal(null);
          }}
        >
          <div className="release-dialog">
            <header className="release-dialog-head">
              <h3>
                收益结算申诉 · {appealModal.row.dataMonth}（{appealModal.row.platformLabel}）
              </h3>
              <button
                type="button"
                className="icon-button"
                disabled={appealModal.submitting}
                onClick={() => setAppealModal(null)}
              >
                <X size={16} />
              </button>
            </header>
            <div className="release-dialog-body">
              <label className="release-field">
                <span>申诉原因</span>
                <select
                  value={appealModal.reason}
                  onChange={(e) =>
                    setAppealModal((p) => (p ? { ...p, reason: e.target.value } : null))
                  }
                >
                  {APPEAL_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
              <label className="release-field">
                <span>详细描述</span>
                <textarea
                  rows={4}
                  value={appealModal.detail}
                  onChange={(e) =>
                    setAppealModal((p) => (p ? { ...p, detail: e.target.value } : null))
                  }
                  placeholder="请详细说明账单异常情况或需要协助核对的信息…"
                />
              </label>
              {appealModal.error ? (
                <p className="release-form-error">{appealModal.error}</p>
              ) : null}
              <div className="release-dialog-foot">
                <button
                  type="button"
                  className="panel-tool"
                  disabled={appealModal.submitting}
                  onClick={() => setAppealModal(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="panel-tool primary-tool"
                  disabled={appealModal.submitting}
                  onClick={() => void handleSubmitAppeal()}
                >
                  {appealModal.submitting ? (
                    <Loader2 size={14} className="is-spinning" />
                  ) : (
                    <Send size={14} />
                  )}
                  提交申诉
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {toastMsg ? (
        <div className="selftest-toast" role="status" aria-live="polite">
          {toastMsg}
        </div>
      ) : null}
    </>
  );
}
