"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Film,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  MessageSquareReply,
  Monitor,
  Package,
  RefreshCw,
  Sparkles,
  Star,
  Tag,
  X,
} from "lucide-react";
import { formatByteSize } from "../../lib/chunker-types";
import { getWorkStatusMeta } from "../../lib/mcdev-release-types";
import type {
  ResourceDetailComment,
  ResourceDetailData,
  ResourceDetailPlatform,
} from "../../lib/mcdev-resource-detail";
import { formatNumber } from "../mcdev/formatters";

export interface ResourceDetailPreviewSeed {
  itemId: string;
  itemName?: string;
  platform?: ResourceDetailPlatform;
  iconUrl?: string;
  authorName?: string;
  modCode?: string;
  priceLabel?: string;
  itemVersion?: string;
  rank?: number;
  boardTitle?: string;
  isOwn?: boolean;
}

interface ResourceDetailModalProps {
  seed: ResourceDetailPreviewSeed | null;
  onClose: () => void;
}

type DetailTab = "intro" | "comments" | "feedbacks";

const QUICK_COMMENT_REPLIES = [
  "感谢支持！后续会持续更新优化～",
  "已收到建议，后续版本改进！",
  "抱歉带来不好的体验，方便补充下具体问题吗？",
];

function renderStarIcons(stars: number) {
  const filled = Math.max(0, Math.min(5, Math.round(stars)));
  return (
    <span className="res-detail-stars" aria-label={`${filled} 星`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          size={12}
          className={n <= filled ? "is-filled" : "is-empty"}
          fill={n <= filled ? "currentColor" : "none"}
          aria-hidden="true"
        />
      ))}
    </span>
  );
}

const ResourceIntroHtml = memo(function ResourceIntroHtml({ html }: { html: string }) {
  const markup = useMemo(() => ({ __html: html }), [html]);
  return <div className="res-detail-intro-html" dangerouslySetInnerHTML={markup} />;
});

export const ResourceDetailModal = memo(function ResourceDetailModal({
  seed,
  onClose,
}: ResourceDetailModalProps) {
  const [detail, setDetail] = useState<ResourceDetailData | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [restrictedMsg, setRestrictedMsg] = useState("");
  const [activeTab, setActiveTab] = useState<DetailTab>("intro");
  const [slideIdx, setSlideIdx] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [standaloneLightbox, setStandaloneLightbox] = useState<{ url: string; label: string } | null>(null);
  const [copiedField, setCopiedField] = useState<"" | "modCode" | "itemId">("");
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyingKey, setReplyingKey] = useState("");
  const [replyNotice, setReplyNotice] = useState("");
  const reqSeqRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

  const loadDetail = useCallback(
    async (target: ResourceDetailPreviewSeed, refresh = false) => {
      const seq = ++reqSeqRef.current;
      setLoading(true);
      setErrorMsg("");
      setRestrictedMsg("");
      try {
        const params = new URLSearchParams({ itemId: target.itemId });
        if (target.platform) params.set("platform", target.platform);
        if (refresh) params.set("refresh", "1");
        const res = await fetch(`/api/mcdev/resource-detail?${params.toString()}`, {
          credentials: "same-origin",
        });
        const payload = (await res.json()) as {
          ok?: boolean;
          restricted?: boolean;
          detail?: ResourceDetailData;
          error?: string;
        };
        if (seq !== reqSeqRef.current) return;
        if (payload.restricted) {
          setRestrictedMsg(
            payload.error ||
              "该作品属于其他开发者，网易开发者平台官方接口仅支持查看本人账号下作品的完整详情与评论。",
          );
          return;
        }
        if (!res.ok || !payload.ok || !payload.detail) {
          throw new Error(payload.error || "获取资源详情失败");
        }
        setDetail(payload.detail);
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : "获取资源详情失败");
      } finally {
        if (seq === reqSeqRef.current) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!seed) {
      setDetail(null);
      setErrorMsg("");
      setRestrictedMsg("");
      setLightboxOpen(false);
      setStandaloneLightbox(null);
      return;
    }
    setDetail(null);
    setActiveTab("intro");
    setSlideIdx(0);
    setLightboxOpen(false);
    setStandaloneLightbox(null);
    setReplyDrafts({});
    setReplyNotice("");
    void loadDetail(seed, false);
  }, [seed, loadDetail]);

  const gallery = useMemo(() => {
    if (detail?.galleryImages?.length) return detail.galleryImages;
    if (seed?.iconUrl) return [{ url: seed.iconUrl, label: "作品封面" }];
    return [];
  }, [detail?.galleryImages, seed?.iconUrl]);

  const safeSlideIdx = gallery.length > 0 ? Math.min(slideIdx, gallery.length - 1) : 0;
  const currentSlide = gallery[safeSlideIdx] ?? null;

  useEffect(() => {
    if (!seed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      const typing = tag === "textarea" || tag === "input";
      if (e.key === "Escape") {
        e.preventDefault();
        if (standaloneLightbox) setStandaloneLightbox(null);
        else if (lightboxOpen) setLightboxOpen(false);
        else onClose();
      } else if (!typing && !standaloneLightbox && gallery.length > 1) {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          setSlideIdx((prev) => (prev - 1 + gallery.length) % gallery.length);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          setSlideIdx((prev) => (prev + 1) % gallery.length);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [seed, lightboxOpen, standaloneLightbox, gallery.length, onClose]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  if (!seed) return null;

  const displayTitle = detail?.itemName || seed.itemName || `资源 ${seed.itemId}`;
  const displayIcon = detail?.iconUrl || seed.iconUrl || "";
  const displayPlatform = detail?.platformLabel || (seed.platform === "pc" ? "电脑版" : "手机版");
  const displayAuthor =
    detail?.authorName || seed.authorName || (seed.isOwn === false ? "广场榜单作品" : "当前开发者");
  const displayModCode = detail?.modCode || seed.modCode || "";
  const displayPrice = detail?.priceLabel || seed.priceLabel || "--";
  const displayVersion = detail?.itemVersion || detail?.modVersion || seed.itemVersion || "--";
  const statusMeta = detail ? getWorkStatusMeta(detail.status, detail.rawStatus) : null;

  function handleCopy(value: string, field: "modCode" | "itemId") {
    if (!value) return;
    void navigator.clipboard?.writeText(value).then(() => {
      setCopiedField(field);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedField(""), 1600);
    });
  }

  async function submitReply(type: "comment" | "feedback", id: string) {
    const key = `${type}:${id}`;
    const content = (replyDrafts[key] || "").trim();
    if (!id || !content) return;
    setReplyingKey(key);
    setReplyNotice("");
    try {
      const res = await fetch("/api/mcdev/community-reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ type, id, content }),
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || "回复失败");
      }
      setReplyDrafts((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setDetail((prev) => {
        if (!prev) return prev;
        if (type === "comment") {
          return {
            ...prev,
            comments: prev.comments.map((c) =>
              c.id === id
                ? {
                    ...c,
                    replies: [...c.replies, content],
                    replyCount: Math.max(c.replyCount + 1, c.replies.length + 1),
                    hasReply: true,
                  }
                : c,
            ),
          };
        }
        return {
          ...prev,
          feedbacks: prev.feedbacks.map((f) =>
            f.id === id
              ? {
                  ...f,
                  replies: [...f.replies, content],
                  replyCount: f.replies.length + 1,
                  hasReply: true,
                }
              : f,
          ),
        };
      });
      setReplyNotice("回复已发送");
    } catch (err) {
      setReplyNotice(err instanceof Error ? err.message : "回复失败，请重试");
    } finally {
      setReplyingKey("");
    }
  }

  const totalRatedInBreakdown = detail
    ? detail.stats.ratingBreakdown[5] +
      detail.stats.ratingBreakdown[4] +
      detail.stats.ratingBreakdown[3] +
      detail.stats.ratingBreakdown[2] +
      detail.stats.ratingBreakdown[1]
    : 0;

  const briefIsDistinct =
    Boolean(detail?.brief) &&
    (!detail?.introHtml ||
      !detail.introHtml.replace(/<[^>]+>/g, "").includes(detail.brief.slice(0, 24)));

  const modalNode = (
    <div
      className="res-detail-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="res-detail-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="res-detail-modal">
        {/* Header */}
        <header className="res-detail-header">
          <div className="res-detail-header-left">
            {displayIcon ? (
              <img className="res-detail-icon" src={displayIcon} alt={displayTitle} />
            ) : (
              <div className="res-detail-icon is-placeholder" aria-hidden="true">
                <Package size={22} />
              </div>
            )}
            <div className="res-detail-head-copy">
              <div className="res-detail-title-row">
                <h2 id="res-detail-title">{displayTitle}</h2>
                {statusMeta ? (
                  <span className={`release-status-badge is-${statusMeta.tone}`}>
                    {statusMeta.label}
                  </span>
                ) : null}
                {detail?.priTypeLabel ? (
                  <span className="release-meta-chip">{detail.priTypeLabel}</span>
                ) : null}
                {detail?.weakOffline ? (
                  <span className="release-status-badge is-danger">弱下架</span>
                ) : null}
              </div>
              <div className="res-detail-subtitle">
                <span>
                  {displayPlatform} · {displayAuthor}
                </span>
                {seed.rank && seed.boardTitle ? (
                  <span className="res-detail-sync-tag">
                    {seed.boardTitle} 第 {seed.rank} 名
                  </span>
                ) : null}
                {detail?.isSync || detail?.syncPcFlag ? (
                  <span className="res-detail-sync-tag">
                    <Monitor size={11} aria-hidden="true" />
                    {detail.isSync ? "已同步 PC" : "开启同步 PC"}
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <div className="res-detail-header-actions">
            <button
              type="button"
              className="panel-tool compact-action"
              disabled={loading}
              title="强制刷新官方最新详情与评论"
              onClick={() => void loadDetail(seed, true)}
            >
              <RefreshCw size={13} className={loading ? "is-spinning" : ""} aria-hidden="true" />
              刷新
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="关闭资源详情"
              title="关闭 (ESC)"
              onClick={onClose}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Weak-offline warning banner if applicable */}
        {detail?.weakOffline && detail.weakOfflineReason ? (
          <div className="res-detail-warn-bar">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>弱下架说明：{detail.weakOfflineReason}</span>
          </div>
        ) : null}

        {/* Restricted info banner (non-own square-rank work) */}
        {restrictedMsg ? (
          <div className="res-detail-info-bar">
            <Sparkles size={15} aria-hidden="true" />
            <span>{restrictedMsg}</span>
          </div>
        ) : null}

        {/* Error banner */}
        {errorMsg ? (
          <div className="res-detail-error">
            <AlertTriangle size={18} aria-hidden="true" />
            <div>
              <strong>读取资源详情失败</strong>
              <p>{errorMsg}</p>
            </div>
            <button
              type="button"
              className="panel-tool"
              onClick={() => void loadDetail(seed, true)}
            >
              重试
            </button>
          </div>
        ) : null}

        {/* Two-Column Body */}
        <div className="res-detail-body">
          {/* LEFT COLUMN: Gallery Carousel + Component Code & Resource ID + Meta */}
          <aside className="res-detail-left">
            <div className="res-detail-carousel">
              {currentSlide ? (
                <button
                  type="button"
                  className="res-detail-stage"
                  title="点击查看大图"
                  onClick={() => setLightboxOpen(true)}
                >
                  <img src={currentSlide.url} alt={currentSlide.label || displayTitle} />
                  <span className="res-detail-zoom-hint" aria-hidden="true">
                    <Maximize2 size={12} />
                    查看大图
                  </span>
                </button>
              ) : (
                <div className="res-detail-stage is-empty">
                  {loading ? (
                    <Loader2 size={22} className="is-spinning" aria-hidden="true" />
                  ) : (
                    <>
                      <ImageIcon size={24} aria-hidden="true" />
                      <span>暂无展示图</span>
                    </>
                  )}
                </div>
              )}

              {gallery.length > 0 ? (
                <div className="res-detail-carousel-nav">
                  <button
                    type="button"
                    className="res-detail-nav-arrow"
                    aria-label="上一张展示图"
                    disabled={gallery.length <= 1}
                    onClick={() =>
                      setSlideIdx((prev) => (prev - 1 + gallery.length) % gallery.length)
                    }
                  >
                    <ChevronLeft size={16} aria-hidden="true" />
                  </button>
                  <span className="res-detail-nav-counter" title={currentSlide?.label}>
                    {safeSlideIdx + 1} / {gallery.length}
                  </span>
                  <button
                    type="button"
                    className="res-detail-nav-arrow"
                    aria-label="下一张展示图"
                    disabled={gallery.length <= 1}
                    onClick={() => setSlideIdx((prev) => (prev + 1) % gallery.length)}
                  >
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                </div>
              ) : null}

              {gallery.length > 1 ? (
                <div className="res-detail-thumbs" role="list" aria-label="展示图缩略图">
                  {gallery.map((img, idx) => (
                    <button
                      key={img.url}
                      type="button"
                      className={`res-detail-thumb-btn ${idx === safeSlideIdx ? "is-active" : ""}`}
                      title={img.label}
                      onClick={() => setSlideIdx(idx)}
                    >
                      <img src={img.url} alt={img.label} loading="lazy" />
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {/* Component Code & Resource ID Card */}
            <div className="res-detail-id-card">
              <div className="res-detail-id-row">
                <div className="res-detail-id-copy">
                  <span className="res-detail-id-label">组件码</span>
                  <strong className="res-detail-id-val is-code">
                    {displayModCode || (loading ? "读取中…" : "暂无")}
                  </strong>
                </div>
                {displayModCode ? (
                  <button
                    type="button"
                    className={`res-detail-copy-btn ${copiedField === "modCode" ? "is-copied" : ""}`}
                    title="复制组件码"
                    aria-label="复制组件码"
                    onClick={() => handleCopy(displayModCode, "modCode")}
                  >
                    {copiedField === "modCode" ? (
                      <>
                        <Check size={13} aria-hidden="true" />
                        <span>已复制</span>
                      </>
                    ) : (
                      <Copy size={14} aria-hidden="true" />
                    )}
                  </button>
                ) : null}
              </div>

              <div className="res-detail-id-row is-secondary">
                <div className="res-detail-id-copy">
                  <span className="res-detail-id-label">资源 ID</span>
                  <code className="res-detail-id-val">{detail?.itemId || seed.itemId}</code>
                </div>
                <button
                  type="button"
                  className={`res-detail-copy-btn ${copiedField === "itemId" ? "is-copied" : ""}`}
                  title="复制资源 ID"
                  aria-label="复制资源 ID"
                  onClick={() => handleCopy(detail?.itemId || seed.itemId, "itemId")}
                >
                  {copiedField === "itemId" ? (
                    <>
                      <Check size={13} aria-hidden="true" />
                      <span>已复制</span>
                    </>
                  ) : (
                    <Copy size={14} aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {/* Supplementary Metadata: Dates, Tags, Latest Package */}
            {detail ? (
              <div className="res-detail-meta-card">
                {detail.onlineTime ? (
                  <div className="res-detail-meta-row">
                    <span>上架时间</span>
                    <time>{detail.onlineTime}</time>
                  </div>
                ) : null}
                {detail.createTime ? (
                  <div className="res-detail-meta-row">
                    <span>创建时间</span>
                    <time>{detail.createTime}</time>
                  </div>
                ) : null}
                {detail.applyReviewTime ? (
                  <div className="res-detail-meta-row">
                    <span>最近提审</span>
                    <time>{detail.applyReviewTime}</time>
                  </div>
                ) : null}
                {detail.resList.length > 0 ? (
                  <div className="res-detail-meta-row">
                    <span>当前资源包</span>
                    <strong title={detail.resList[0].resName}>
                      {detail.resList[0].resName}
                      {detail.resList[0].resSize > 0
                        ? ` (${formatByteSize(detail.resList[0].resSize)})`
                        : ""}
                    </strong>
                  </div>
                ) : null}
                {detail.tags.length > 0 ? (
                  <div className="res-detail-tags-wrap">
                    <Tag size={12} aria-hidden="true" />
                    {detail.tags.map((tag) => (
                      <span className="res-detail-tag" key={tag}>
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </aside>

          {/* RIGHT COLUMN: 6 KPIs + Tabs (资源介绍 / 评论与评分) */}
          <section className="res-detail-right">
            {/* 5 Core Metrics Strip */}
            <div className="res-detail-kpi-grid" aria-label="资源核心统计">
              <div
                className="res-detail-kpi"
                title={detail?.stats.downloadsNote || "官方接口累计下载统计"}
              >
                <span>总下载</span>
                <strong>
                  {detail
                    ? detail.stats.totalDownloads !== null
                      ? formatNumber(detail.stats.totalDownloads)
                      : "--"
                    : "…"}
                </strong>
              </div>
              <div className="res-detail-kpi">
                <span>评分</span>
                <strong className="is-rating">
                  {detail ? (
                    detail.stats.averageRating !== null ? (
                      <>
                        {detail.stats.averageRating.toFixed(1)}
                        <Star size={14} fill="currentColor" aria-hidden="true" />
                      </>
                    ) : (
                      "--"
                    )
                  ) : (
                    "…"
                  )}
                </strong>
              </div>
              <div className="res-detail-kpi">
                <span>评论</span>
                <strong>{detail ? formatNumber(detail.stats.commentCount) : "…"}</strong>
              </div>
              <div className="res-detail-kpi">
                <span>定价</span>
                <strong>{displayPrice}</strong>
              </div>
              <div className="res-detail-kpi">
                <span>版本</span>
                <strong>{displayVersion}</strong>
              </div>
            </div>

            {/* Tabs */}
            <nav className="res-detail-tabs" role="tablist" aria-label="资源详情分页">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "intro"}
                className={activeTab === "intro" ? "is-active" : ""}
                onClick={() => setActiveTab("intro")}
              >
                资源介绍
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "comments"}
                className={activeTab === "comments" ? "is-active" : ""}
                onClick={() => setActiveTab("comments")}
              >
                评论与评分
                {detail ? <em>{formatNumber(detail.stats.commentCount)}</em> : null}
              </button>
              {detail && detail.feedbacks.length > 0 ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "feedbacks"}
                  className={activeTab === "feedbacks" ? "is-active" : ""}
                  onClick={() => setActiveTab("feedbacks")}
                >
                  问题反馈
                  <em>{formatNumber(detail.feedbacks.length)}</em>
                </button>
              ) : null}
            </nav>

            {/* Tab Pane */}
            <div className="res-detail-tab-pane">
              {loading && !detail ? (
                <div className="res-detail-loading">
                  <Loader2 size={20} className="is-spinning" aria-hidden="true" />
                  <span>正在加载资源详情、数据统计与玩家评论…</span>
                </div>
              ) : activeTab === "intro" ? (
                <div className="res-detail-intro-wrap">
                  {briefIsDistinct && detail?.brief ? (
                    <div className="res-detail-brief-box">
                      <span>简介</span>
                      <p>{detail.brief}</p>
                    </div>
                  ) : null}

                  {detail?.introHtml ? (
                    <ResourceIntroHtml html={detail.introHtml} />
                  ) : (
                    <div className="res-detail-empty">
                      <span>
                        {restrictedMsg
                          ? "非本人作品暂无法通过开发者后台接口拉取详细图文介绍。"
                          : "该资源暂未填写详细介绍。"}
                      </span>
                    </div>
                  )}

                  {detail?.updateSummary || detail?.currentChangeLog ? (
                    <div className="res-detail-changelog">
                      <h4>更新说明</h4>
                      {detail.updateSummary ? <p>{detail.updateSummary}</p> : null}
                      {detail.currentChangeLog && detail.currentChangeLog !== detail.updateSummary ? (
                        <p>{detail.currentChangeLog}</p>
                      ) : null}
                    </div>
                  ) : null}

                  {detail && detail.videos.length > 0 ? (
                    <div className="res-detail-videos">
                      <h4>
                        <Film size={14} aria-hidden="true" />
                        宣传视频（{detail.videos.length}）
                      </h4>
                      <div className="res-detail-video-grid">
                        {detail.videos.map((v, i) => (
                          <video
                            key={`${v.url}-${i}`}
                            controls
                            preload="metadata"
                            poster={v.cover || undefined}
                            src={v.url}
                          />
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : activeTab === "comments" ? (
                <div className="res-detail-comments-wrap">
                  {detail && (detail.stats.averageRating !== null || totalRatedInBreakdown > 0) ? (
                    <div className="res-detail-rating-summary">
                      <div className="res-detail-rating-score">
                        <strong>
                          {detail.stats.averageRating !== null
                            ? detail.stats.averageRating.toFixed(1)
                            : "--"}
                        </strong>
                        {detail.stats.averageRating !== null
                          ? renderStarIcons(detail.stats.averageRating)
                          : null}
                        <small>{formatNumber(detail.stats.ratingCount)} 人评分</small>
                      </div>
                      <div className="res-detail-rating-bars" aria-label="星级分布">
                        {([5, 4, 3, 2, 1] as const).map((star) => {
                          const cnt = detail.stats.ratingBreakdown[star];
                          const pct =
                            totalRatedInBreakdown > 0
                              ? Math.round((cnt / totalRatedInBreakdown) * 100)
                              : 0;
                          return (
                            <div className="res-detail-rating-bar-row" key={star}>
                              <span>{star} 星</span>
                              <div className="res-detail-bar-track">
                                <div
                                  className="res-detail-bar-fill"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <em>{cnt}</em>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {replyNotice ? <p className="res-detail-reply-notice">{replyNotice}</p> : null}

                  {detail && detail.comments.length > 0 ? (
                    <div className="res-detail-comment-list">
                      {detail.comments.map((comment: ResourceDetailComment) => {
                        const rKey = `comment:${comment.id}`;
                        return (
                          <article
                            className="res-detail-comment-card"
                            key={comment.id || `${comment.nickname}-${comment.publishTime}`}
                          >
                            <div className="res-detail-comment-head">
                              <div className="res-detail-comment-user">
                                <strong>{comment.nickname}</strong>
                                {comment.stars > 0 ? renderStarIcons(comment.stars) : null}
                                {comment.hasReply ? (
                                  <em className="res-detail-replied-pill">已回复</em>
                                ) : (
                                  <em className="res-detail-pending-pill">未回复</em>
                                )}
                              </div>
                              <time>{comment.publishTime || "--"}</time>
                            </div>
                            <p className="res-detail-comment-body">{comment.content}</p>
                            {comment.replies.length > 0 ? (
                              <div className="res-detail-reply-box-list">
                                {comment.replies.map((rep, idx) => (
                                  <div className="res-detail-reply-item" key={`${rKey}-r-${idx}`}>
                                    <CheckCircle2 size={12} aria-hidden="true" />
                                    <span>
                                      <b>{comment.replies.length > 1 ? `回复 #${idx + 1}：` : "开发者回复："}</b>
                                      {rep}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            ) : null}
                            {comment.id ? (
                              <details className="res-detail-reply-disclosure">
                                <summary>
                                  <MessageSquareReply size={13} aria-hidden="true" />
                                  {comment.hasReply ? "再次回复" : "回复此评论"}
                                </summary>
                                <div className="res-detail-reply-composer">
                                  <div className="reply-quick-chips">
                                    <Sparkles size={11} aria-hidden="true" />
                                    {QUICK_COMMENT_REPLIES.map((snippet) => (
                                      <button
                                        key={snippet}
                                        type="button"
                                        onClick={() =>
                                          setReplyDrafts((prev) => ({
                                            ...prev,
                                            [rKey]: prev[rKey]
                                              ? `${prev[rKey]} ${snippet}`
                                              : snippet,
                                          }))
                                        }
                                      >
                                        {snippet}
                                      </button>
                                    ))}
                                  </div>
                                  <div className="res-detail-reply-input-row">
                                    <textarea
                                      rows={2}
                                      placeholder="输入回复内容（⌘/Ctrl + Enter 发送）"
                                      value={replyDrafts[rKey] ?? ""}
                                      onChange={(e) =>
                                        setReplyDrafts((prev) => ({
                                          ...prev,
                                          [rKey]: e.target.value,
                                        }))
                                      }
                                      onKeyDown={(e) => {
                                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                                          e.preventDefault();
                                          void submitReply("comment", comment.id);
                                        }
                                      }}
                                    />
                                    <button
                                      type="button"
                                      className="panel-tool primary-tool compact-action"
                                      disabled={
                                        replyingKey === rKey || !(replyDrafts[rKey] || "").trim()
                                      }
                                      onClick={() => void submitReply("comment", comment.id)}
                                    >
                                      {replyingKey === rKey ? "发送中…" : "发送"}
                                    </button>
                                  </div>
                                </div>
                              </details>
                            ) : null}
                          </article>
                        );
                      })}
                      {detail.commentsTruncated ? (
                        <p className="res-detail-footnote">
                          仅展示近期已匹配到的评论，更多历史评论可在左侧「评论反馈」中按日期区间检索。
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <div className="res-detail-empty">
                      <MessageSquareReply size={20} aria-hidden="true" />
                      <span>暂无该作品的评论与评分记录</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="res-detail-comments-wrap">
                  {detail && detail.feedbacks.length > 0 ? (
                    <div className="res-detail-comment-list">
                      {detail.feedbacks.map((fb) => {
                        const fKey = `feedback:${fb.id}`;
                        return (
                          <article
                            className="res-detail-comment-card"
                            key={fb.id || `${fb.nickname}-${fb.publishTime}`}
                          >
                            <div className="res-detail-comment-head">
                              <div className="res-detail-comment-user">
                                <strong>{fb.nickname}</strong>
                                {fb.feedbackType ? (
                                  <em className="res-detail-type-pill">{fb.feedbackType}</em>
                                ) : null}
                                {fb.hasReply ? (
                                  <em className="res-detail-replied-pill">已回复</em>
                                ) : (
                                  <em className="res-detail-pending-pill">待处理</em>
                                )}
                              </div>
                              <time>{fb.publishTime || "--"}</time>
                            </div>
                            <p className="res-detail-comment-body">{fb.content}</p>
                            {fb.images && fb.images.length > 0 ? (
                              <div className="res-detail-feedback-pics">
                                {fb.images.map((src, idx) => {
                                  const proxyUrl = `/api/mcdev/resource-detail?action=feedback_image&url=${encodeURIComponent(src)}`;
                                  const label = `${fb.nickname} 的反馈截图 ${idx + 1}`;
                                  return (
                                    <button
                                      key={`${fKey}-pic-${idx}`}
                                      type="button"
                                      className="res-detail-feedback-pic-btn"
                                      title="点击查看大图"
                                      onClick={() => setStandaloneLightbox({ url: proxyUrl, label })}
                                    >
                                      <img src={proxyUrl} alt={label} />
                                    </button>
                                  );
                                })}
                              </div>
                            ) : null}
                            {fb.replies.length > 0 ? (
                              <div className="res-detail-reply-box-list">
                                {fb.replies.map((rep, idx) => (
                                  <div className="res-detail-reply-item" key={`${fKey}-r-${idx}`}>
                                    <CheckCircle2 size={12} aria-hidden="true" />
                                    <span>
                                      <b>开发者回复：</b>
                                      {rep}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            ) : null}
                            {fb.id && !fb.forbidReply ? (
                              <details className="res-detail-reply-disclosure">
                                <summary>
                                  <MessageSquareReply size={13} aria-hidden="true" />
                                  {fb.hasReply ? "再次回复" : "回复此反馈"}
                                </summary>
                                <div className="res-detail-reply-composer">
                                  <div className="res-detail-reply-input-row">
                                    <textarea
                                      rows={2}
                                      placeholder="回复此问题反馈（⌘/Ctrl + Enter 发送）"
                                      value={replyDrafts[fKey] ?? ""}
                                      onChange={(e) =>
                                        setReplyDrafts((prev) => ({
                                          ...prev,
                                          [fKey]: e.target.value,
                                        }))
                                      }
                                      onKeyDown={(e) => {
                                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                                          e.preventDefault();
                                          void submitReply("feedback", fb.id);
                                        }
                                      }}
                                    />
                                    <button
                                      type="button"
                                      className="panel-tool primary-tool compact-action"
                                      disabled={
                                        replyingKey === fKey || !(replyDrafts[fKey] || "").trim()
                                      }
                                      onClick={() => void submitReply("feedback", fb.id)}
                                    >
                                      {replyingKey === fKey ? "发送中…" : "发送"}
                                    </button>
                                  </div>
                                </div>
                              </details>
                            ) : null}
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="res-detail-empty">
                      <span>暂无该作品的问题反馈</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Standalone Lightbox for Feedback Screenshots */}
      {standaloneLightbox ? (
        <div
          className="res-detail-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={standaloneLightbox.label}
          onClick={(e) => {
            if (e.target === e.currentTarget) setStandaloneLightbox(null);
          }}
        >
          <button
            type="button"
            className="res-detail-lightbox-close"
            aria-label="关闭大图"
            onClick={() => setStandaloneLightbox(null)}
          >
            <X size={20} />
          </button>
          <figure className="res-detail-lightbox-figure">
            <img src={standaloneLightbox.url} alt={standaloneLightbox.label} />
            <figcaption>{standaloneLightbox.label}</figcaption>
          </figure>
        </div>
      ) : null}

      {/* Full-Screen Gallery Lightbox */}
      {lightboxOpen && currentSlide ? (
        <div
          className="res-detail-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="展示图大图预览"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLightboxOpen(false);
          }}
        >
          <button
            type="button"
            className="res-detail-lightbox-close"
            aria-label="关闭大图"
            onClick={() => setLightboxOpen(false)}
          >
            <X size={20} />
          </button>
          {gallery.length > 1 ? (
            <button
              type="button"
              className="res-detail-lightbox-arrow is-prev"
              aria-label="上一张"
              onClick={() => setSlideIdx((prev) => (prev - 1 + gallery.length) % gallery.length)}
            >
              <ChevronLeft size={24} />
            </button>
          ) : null}
          <figure className="res-detail-lightbox-figure">
            <img src={currentSlide.url} alt={currentSlide.label} />
            <figcaption>
              {currentSlide.label} · {safeSlideIdx + 1} / {gallery.length}
            </figcaption>
          </figure>
          {gallery.length > 1 ? (
            <button
              type="button"
              className="res-detail-lightbox-arrow is-next"
              aria-label="下一张"
              onClick={() => setSlideIdx((prev) => (prev + 1) % gallery.length)}
            >
              <ChevronRight size={24} />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
});
