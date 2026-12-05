"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, MessageSquareReply, RefreshCw, Sparkles } from "lucide-react";
import type { SyncPayload } from "../mcdev/types";
import {
  asRecord,
  communityTimeKeys,
  extractCommunityReplies,
  extractData,
  formatNumber,
  formatTime,
  getListItems,
  getShanghaiToday,
  isWithinDateRange,
  mergeCommunityReplies,
  readBoolean,
  readNumber,
  readReplyFlag,
  readString,
  readTimestamp,
  sortByTimeDesc,
} from "../mcdev/formatters";
import { Panel } from "./dashboard-widgets";

const COMMUNITY_REPLIES_STORAGE_KEY = "luoyue_community_replies_v1";
const MAX_STORED_COMMUNITY_REPLIES = 300;

function loadStoredLocalReplies(): Record<string, string[]> {
  try {
    const raw = window.localStorage.getItem(COMMUNITY_REPLIES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) {
        result[k] = [v.trim()];
      } else if (Array.isArray(v)) {
        const cleaned = v
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .map((item) => item.trim());
        if (cleaned.length) result[k] = cleaned;
      }
    }
    return result;
  } catch {
    return {};
  }
}

function persistLocalReplies(replies: Record<string, string[]>) {
  try {
    const entries = Object.entries(replies);
    const trimmed =
      entries.length > MAX_STORED_COMMUNITY_REPLIES
        ? Object.fromEntries(entries.slice(-MAX_STORED_COMMUNITY_REPLIES))
        : replies;
    window.localStorage.setItem(COMMUNITY_REPLIES_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

const COMMENT_QUICK_REPLIES = [
  "感谢支持！后续会持续更新优化～",
  "已收到建议，后续版本改进！",
  "抱歉带来不好的体验，方便补充下具体问题吗？",
  "不太明白，是否可以进君羊反馈，谢谢",
  "爱玩不玩，不玩滚蛋",
];

const FEEDBACK_QUICK_REPLIES = [
  "已收到反馈，我们会尽快排查并修复！",
  "方便补充下具体触发步骤吗？",
  "该问题已记录，将在下个版本修复！",
  "不太明白，是否可以进君羊反馈，谢谢",
  "爱玩不玩，不玩滚蛋",
];

export function CommunityPanel({
  active,
  syncData,
  isSyncing,
  refreshNonce = 0,
  onSync,
}: {
  active: boolean;
  syncData: SyncPayload | null;
  isSyncing: boolean;
  refreshNonce?: number;
  onSync: (communityRange?: { startDate?: string; endDate?: string; scope?: "core" | "community" | "all" }) => Promise<void>;
}) {
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [localReplies, setLocalReplies] = useState<Record<string, string[]>>({});
  const [replyingKey, setReplyingKey] = useState("");
  const [communityNotice, setCommunityNotice] = useState("");
  const [communityStartDate, setCommunityStartDate] = useState(getShanghaiToday);
  const [communityEndDate, setCommunityEndDate] = useState(getShanghaiToday);
  const [communityView, setCommunityView] = useState<"comment" | "feedback">("comment");
  const hasLoadedCommunity = Boolean(
    syncData?.endpoints.comments?.ok || syncData?.endpoints.feedback?.ok,
  );
  const autoLoadedRef = useRef(false);
  const lastRefreshNonceRef = useRef(refreshNonce);
  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;
  const detailsRefs = useRef<Record<string, HTMLDetailsElement | null>>({});

  useEffect(() => {
    setLocalReplies(loadStoredLocalReplies());
  }, []);

  useEffect(() => {
    if (!active || hasLoadedCommunity) {
      autoLoadedRef.current = false;
      return;
    }
    if (isSyncing || autoLoadedRef.current) return;
    autoLoadedRef.current = true;
    void onSyncRef.current({ startDate: communityStartDate, endDate: communityEndDate, scope: "community" });
  }, [active, hasLoadedCommunity, isSyncing, communityStartDate, communityEndDate]);

  useEffect(() => {
    if (refreshNonce === lastRefreshNonceRef.current) return;
    lastRefreshNonceRef.current = refreshNonce;
    if (!active && !hasLoadedCommunity) return;
    void onSyncRef.current({ startDate: communityStartDate, endDate: communityEndDate, scope: "community" });
  }, [refreshNonce, active, hasLoadedCommunity, communityStartDate, communityEndDate]);

  const commentItems = getListItems(syncData?.endpoints.comments?.data);
  const feedbackItems = getListItems(syncData?.endpoints.feedback?.data);
  const communityReferenceDate = communityStartDate || communityEndDate;
  const filteredCommentItems = sortByTimeDesc(
    commentItems.filter((comment) =>
      isWithinDateRange(comment, communityTimeKeys, communityStartDate, communityEndDate),
    ),
    communityTimeKeys,
    communityReferenceDate,
  );
  const filteredFeedbackItems = sortByTimeDesc(
    feedbackItems.filter((feedback) =>
      isWithinDateRange(feedback, communityTimeKeys, communityStartDate, communityEndDate, true),
    ),
    communityTimeKeys,
    communityReferenceDate,
  );
  const hasUnmatchedCommentItems = Boolean(syncData && commentItems.length > 0 && filteredCommentItems.length === 0);
  const hasUnmatchedFeedbackItems = Boolean(syncData && feedbackItems.length > 0 && filteredFeedbackItems.length === 0);
  const displayedCommentItems = filteredCommentItems;
  const displayedFeedbackItems = filteredFeedbackItems;
  const hideFeedbackColumn = displayedFeedbackItems.length === 0;
  const showFeedback = !hideFeedbackColumn && communityView === "feedback";
  const hasUndatedFeedbackItems = displayedFeedbackItems.some((feedback) =>
    !readTimestamp(feedback, communityTimeKeys, communityReferenceDate),
  );
  const commentsEndpointError =
    syncData?.endpoints.comments?.ok === false ? syncData.endpoints.comments.error ?? "评论接口请求失败" : "";
  const feedbackEndpointError =
    syncData?.endpoints.feedback?.ok === false ? syncData.endpoints.feedback.error ?? "反馈接口请求失败" : "";
  const communityStatusNotice = [
    communityNotice,
    hasUnmatchedCommentItems ? "评论接口返回了历史数据，但当前日期范围没有匹配记录。" : "",
    hasUnmatchedFeedbackItems ? "反馈接口返回了历史数据，但当前日期范围没有匹配记录。" : "",
    hasUndatedFeedbackItems ? "部分反馈没有可识别的日期，已保留显示。" : "",
    commentsEndpointError ? `评论接口：${commentsEndpointError}` : "",
    feedbackEndpointError ? `反馈接口：${feedbackEndpointError}` : "",
  ]
    .filter(Boolean)
    .join(" / ");

  function updateReplyDraft(key: string, value: string) {
    setReplyDrafts((drafts) => ({ ...drafts, [key]: value }));
  }

  function applyQuickReply(key: string, snippet: string) {
    setReplyDrafts((drafts) => {
      const current = drafts[key]?.trim() ?? "";
      return { ...drafts, [key]: current ? `${current} ${snippet}` : snippet };
    });
  }

  async function submitCommunityReply(type: "comment" | "feedback", id: string) {
    const key = `${type}:${id}`;
    const content = replyDrafts[key]?.trim() ?? "";
    if (!id || !content) {
      setCommunityNotice("请输入回复内容。");
      return;
    }

    setReplyingKey(key);
    setCommunityNotice("");
    try {
      const response = await fetch("/api/mcdev/community-reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, id, content }),
      });
      const payload = (await response.json()) as { ok?: boolean; error?: string };
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error ?? "回复失败");
      }

      setReplyDrafts((drafts) => {
        const next = { ...drafts };
        delete next[key];
        return next;
      });
      setLocalReplies((replies) => {
        const prevList = replies[key] ?? [];
        const nextList = prevList.includes(content) ? prevList : [...prevList, content];
        const next = { ...replies, [key]: nextList };
        persistLocalReplies(next);
        return next;
      });
      const detailsEl = detailsRefs.current[key];
      if (detailsEl) detailsEl.open = false;
      setCommunityNotice("回复成功，已刷新列表。");
      await onSync({ startDate: communityStartDate, endDate: communityEndDate, scope: "community" });
    } catch (replyError) {
      setCommunityNotice(replyError instanceof Error ? replyError.message : "回复失败");
    } finally {
      setReplyingKey("");
    }
  }

  return (
    <Panel
      className="community-panel"
      hidden={!active}
      id="community"
      eyebrow="Community"
      title="互动记录"
      action={
        <div className="community-counts" aria-label="互动统计">
          <span>评论 <b>{syncData ? formatNumber(displayedCommentItems.length) : "--"}</b></span>
          {!hideFeedbackColumn ? <span>反馈 <b>{formatNumber(displayedFeedbackItems.length)}</b></span> : null}
          <span>未读 <b>{readString(asRecord(extractData(syncData?.endpoints.mailbox?.data)), ["count", "unread"], "--")}</b></span>
        </div>
      }
    >
      <div className="community-filters">
        <label>
          <span>开始日期</span>
          <input
            className="date-input"
            type="date"
            value={communityStartDate}
            onChange={(event) => setCommunityStartDate(event.target.value)}
          />
        </label>
        <label>
          <span>结束日期</span>
          <input
            className="date-input"
            type="date"
            value={communityEndDate}
            onChange={(event) => setCommunityEndDate(event.target.value)}
          />
        </label>
        <button
          className="panel-tool compact-action"
          type="button"
          onClick={() => {
            const today = getShanghaiToday();
            setCommunityStartDate(today);
            setCommunityEndDate(today);
          }}
        >
          今天
        </button>
        <button
          className="panel-tool primary-tool compact-action"
          type="button"
          disabled={isSyncing}
          onClick={() => onSync({ startDate: communityStartDate, endDate: communityEndDate, scope: "community" })}
        >
          <RefreshCw size={14} className={isSyncing ? "is-spinning" : ""} aria-hidden="true" />
          {isSyncing ? "同步中" : "刷新互动"}
        </button>
      </div>
      {communityStatusNotice ? <p className="community-notice">{communityStatusNotice}</p> : null}

      {!hideFeedbackColumn ? (
        <div className="community-view-switch" role="group" aria-label="互动类型">
          <button type="button" aria-pressed={!showFeedback} onClick={() => setCommunityView("comment")}>
            评论 <span>{formatNumber(displayedCommentItems.length)}</span>
          </button>
          <button type="button" aria-pressed={showFeedback} onClick={() => setCommunityView("feedback")}>
            反馈 <span>{formatNumber(displayedFeedbackItems.length)}</span>
          </button>
        </div>
      ) : null}

      <div className={`message-columns ${hideFeedbackColumn ? "is-comments-only" : ""}`}>
        <div className="message-list" hidden={showFeedback}>
          <h3>最新评论（{formatNumber(displayedCommentItems.length)} 条）</h3>
          {displayedCommentItems.length ? (
            displayedCommentItems.map((comment) => {
              const id = readString(comment, ["_id", "id"], "");
              const modId = readString(comment, ["iid", "item_id", "itemId", "res_id", "resId"], "");
              const key = `comment:${id}`;
              const serverReplies = extractCommunityReplies(comment);
              const replyList = mergeCommunityReplies(serverReplies, localReplies[key]);
              const commentedNum = readNumber(comment, ["commented_num", "commentedNum"]);
              const replyCount = Math.max(replyList.length, commentedNum);
              const hasReply = replyCount > 0 || readReplyFlag(comment);
              const commentTime = readTimestamp(comment, communityTimeKeys, communityReferenceDate);
              return (
                <article className="message-row" key={id || `${modId}-${readString(comment, communityTimeKeys, "")}`}>
                  <div className="message-head-block">
                    <div className="message-title-line">
                      <strong>{readString(comment, ["res_name", "resName"], "未知资源")}</strong>
                      {modId ? <code className="message-mod-id">ID {modId}</code> : null}
                    </div>
                    <span className="message-subline">
                      {readString(comment, ["nickname"], "匿名玩家")} · {formatTime(commentTime, communityReferenceDate)}
                    </span>
                  </div>
                  <p className="message-body">{readString(comment, ["user_comment", "userComment"], "无评论内容")}</p>
                  {replyList.length > 0 ? (
                    <div className="message-reply-bubble">
                      <CheckCircle2 size={13} className="message-reply-icon" aria-hidden="true" />
                      <p className="message-reply-inline">
                        {replyList.map((text, idx) => (
                          <span className="message-reply-segment" key={`${key}-reply-${idx}`}>
                            {idx > 0 ? <span className="message-reply-sep" aria-hidden="true"> · </span> : null}
                            <strong className="message-reply-tag">
                              {replyList.length === 1
                                ? "回复："
                                : idx === 0
                                  ? "首次："
                                  : idx === 1
                                    ? "再次："
                                    : `第${idx + 1}次：`}
                            </strong>
                            <span>{text}</span>
                          </span>
                        ))}
                      </p>
                    </div>
                  ) : null}
                  <div className="message-meta">
                    <em className="is-stars">{readString(comment, ["stars"], "--")} 星</em>
                    {hasReply ? (
                      <em className="is-replied">{replyCount > 1 ? `已回复 ${replyCount} 次` : "已回复"}</em>
                    ) : (
                      <em className="is-pending">未回复</em>
                    )}
                  </div>
                  <details
                    className="reply-disclosure"
                    ref={(el) => {
                      detailsRefs.current[key] = el;
                    }}
                  >
                    <summary>
                      <MessageSquareReply size={15} aria-hidden="true" />
                      {hasReply ? "再次回复" : "回复"}
                    </summary>
                    <div className="reply-composer">
                      <div className="reply-quick-chips" aria-label="快捷回复">
                        <Sparkles size={12} aria-hidden="true" />
                        {COMMENT_QUICK_REPLIES.map((snippet) => (
                          <button
                            key={snippet}
                            type="button"
                            onClick={() => applyQuickReply(key, snippet)}
                          >
                            {snippet}
                          </button>
                        ))}
                      </div>
                      <div className="reply-box">
                        <textarea
                          aria-label={hasReply ? "再次回复评论" : "回复评论"}
                          placeholder={
                            hasReply
                              ? "补充或再次回复这条评论（⌘/Ctrl + Enter 快速发送）"
                              : "回复这条评论（⌘/Ctrl + Enter 快速发送）"
                          }
                          value={replyDrafts[key] ?? ""}
                          onChange={(event) => updateReplyDraft(key, event.target.value)}
                          onKeyDown={(event) => {
                            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                              event.preventDefault();
                              void submitCommunityReply("comment", id);
                            }
                          }}
                        />
                        <button
                          className="panel-tool primary-tool compact-action"
                          type="button"
                          disabled={!id || replyingKey === key}
                          onClick={() => submitCommunityReply("comment", id)}
                        >
                          {replyingKey === key ? "提交中" : hasReply ? "再次回复" : "发送回复"}
                        </button>
                      </div>
                    </div>
                  </details>
                </article>
              );
            })
          ) : isSyncing ? (
            <div className="empty-state compact-empty" role="status" aria-live="polite">
              <RefreshCw size={22} className="is-spinning" aria-hidden="true" />
              <strong>正在同步评论…</strong>
              <span>正在拉取当前日期范围的评论与反馈数据。</span>
            </div>
          ) : (
            <div className="empty-state compact-empty">
              <MessageSquareReply size={22} aria-hidden="true" />
              <strong>暂无评论</strong>
              <span>当前日期范围没有评论记录，可调整日期后点击“刷新互动”。</span>
            </div>
          )}
        </div>

        {hideFeedbackColumn ? null : (
          <div className="message-list" hidden={!showFeedback}>
            <h3>最新反馈（{formatNumber(displayedFeedbackItems.length)} 条）</h3>
            {displayedFeedbackItems.map((feedback) => {
              const id = readString(feedback, ["_id", "id", "feedback_id", "feedbackId"], "");
              const modId = readString(feedback, ["iid", "item_id", "itemId", "res_id", "resId"], "");
              const key = `feedback:${id}`;
              const serverReplies = extractCommunityReplies(feedback);
              const replyList = mergeCommunityReplies(serverReplies, localReplies[key]);
              const replyCount = replyList.length;
              const hasReply = replyCount > 0 || readReplyFlag(feedback);
              const forbidReply = readBoolean(feedback, ["forbid_reply", "forbidReply"]);
              const feedbackTime = readTimestamp(feedback, communityTimeKeys, communityReferenceDate);
              return (
                <article className="message-row" key={id || `${modId}-${readString(feedback, communityTimeKeys, "")}`}>
                  <div className="message-head-block">
                    <div className="message-title-line">
                      <strong>{readString(feedback, ["res_name", "resName"], "未知资源")}</strong>
                      {modId ? <code className="message-mod-id">ID {modId}</code> : null}
                    </div>
                    <span className="message-subline">
                      {readString(feedback, ["commit_nickname", "commitNickname"], "匿名玩家")} · {formatTime(feedbackTime, communityReferenceDate)}
                    </span>
                  </div>
                  <p className="message-body">{readString(feedback, ["content"], "无反馈内容")}</p>
                  {replyList.length > 0 ? (
                    <div className="message-reply-bubble">
                      <CheckCircle2 size={13} className="message-reply-icon" aria-hidden="true" />
                      <p className="message-reply-inline">
                        {replyList.map((text, idx) => (
                          <span className="message-reply-segment" key={`${key}-reply-${idx}`}>
                            {idx > 0 ? <span className="message-reply-sep" aria-hidden="true"> · </span> : null}
                            <strong className="message-reply-tag">
                              {replyList.length === 1
                                ? "回复："
                                : idx === 0
                                  ? "首次："
                                  : idx === 1
                                    ? "再次："
                                    : `第${idx + 1}次：`}
                            </strong>
                            <span>{text}</span>
                          </span>
                        ))}
                      </p>
                    </div>
                  ) : null}
                  <div className="message-meta">
                    <em className="is-type">{readString(feedback, ["type"], "反馈")}</em>
                    {hasReply ? (
                      <em className="is-replied">{replyCount > 1 ? `已回复 ${replyCount} 次` : "已回复"}</em>
                    ) : (
                      <em className={forbidReply ? "is-forbid" : "is-pending"}>{forbidReply ? "禁止回复" : "未回复"}</em>
                    )}
                  </div>
                  {!forbidReply ? (
                    <details
                      className="reply-disclosure"
                      ref={(el) => {
                        detailsRefs.current[key] = el;
                      }}
                    >
                      <summary>
                        <MessageSquareReply size={15} aria-hidden="true" />
                        {hasReply ? "再次回复" : "回复"}
                      </summary>
                      <div className="reply-composer">
                        <div className="reply-quick-chips" aria-label="快捷回复">
                          <Sparkles size={12} aria-hidden="true" />
                          {FEEDBACK_QUICK_REPLIES.map((snippet) => (
                            <button
                              key={snippet}
                              type="button"
                              onClick={() => applyQuickReply(key, snippet)}
                            >
                              {snippet}
                            </button>
                          ))}
                        </div>
                        <div className="reply-box">
                          <textarea
                            aria-label={hasReply ? "再次回复反馈" : "回复反馈"}
                            disabled={forbidReply}
                            placeholder={
                              forbidReply
                                ? "这条反馈官方标记为禁止回复"
                                : hasReply
                                  ? "补充或再次回复这条反馈（⌘/Ctrl + Enter 快速发送）"
                                  : "回复这条反馈（⌘/Ctrl + Enter 快速发送）"
                            }
                            value={replyDrafts[key] ?? ""}
                            onChange={(event) => updateReplyDraft(key, event.target.value)}
                            onKeyDown={(event) => {
                              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                                event.preventDefault();
                                void submitCommunityReply("feedback", id);
                              }
                            }}
                          />
                          <button
                            className="panel-tool primary-tool compact-action"
                            type="button"
                            disabled={!id || forbidReply || replyingKey === key}
                            onClick={() => submitCommunityReply("feedback", id)}
                          >
                            {replyingKey === key ? "提交中" : hasReply ? "再次回复" : "发送回复"}
                          </button>
                        </div>
                      </div>
                    </details>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </Panel>
  );
}
