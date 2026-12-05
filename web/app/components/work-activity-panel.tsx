"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Clock3,
  ExternalLink,
  Film,
  Image as ImageIcon,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  Trophy,
  Upload,
  X,
} from "lucide-react";
import { Panel } from "./dashboard-widgets";
import { PeRichTextEditor } from "./pe-rich-text-editor";
import { sanitizeMailHtml } from "../../lib/mcdev-mailbox-types";
import { formatByteSize } from "../../lib/chunker-types";
import {
  formatActivityDate,
  getActivityStatusMeta,
  type WorkActivityCandidate,
  type WorkActivityDetail,
  type WorkActivityModule,
  type WorkActivitySummary,
} from "../../lib/mcdev-work-activity";
import type { NetEaseFileInfoDTO, UploadedNetEaseFile } from "../../lib/mcdev-release-types";

interface WorkActivityPanelProps {
  active: boolean;
}

type ActivityFilter = "all" | "open" | "ended";

async function uploadActivityMedia(
  file: File,
  fileType: "image" | "video",
): Promise<UploadedNetEaseFile> {
  const form = new FormData();
  form.append("file", file);
  form.append("fileType", fileType);
  const res = await fetch("/api/mcdev/release/upload", {
    method: "POST",
    body: form,
    credentials: "same-origin",
  });
  const rawText = await res.text();
  let payload: { ok?: boolean; file?: UploadedNetEaseFile; error?: string } = {};
  try {
    payload = rawText ? (JSON.parse(rawText) as typeof payload) : {};
  } catch {
    throw new Error(
      res.status === 413
        ? "文件体积超过上传限制，请压缩后再试"
        : `上传接口返回异常 (${res.status})`,
    );
  }
  if (!res.ok || !payload.ok || !payload.file) {
    throw new Error(payload.error || "上传文件失败");
  }
  return payload.file;
}

export function WorkActivityPanel({ active }: WorkActivityPanelProps) {
  // Level 1: activity list
  const [activities, setActivities] = useState<WorkActivitySummary[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState("");
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [searchText, setSearchText] = useState("");

  // Level 2: activity detail
  const [selectedActivity, setSelectedActivity] = useState<WorkActivitySummary | null>(null);
  const [detail, setDetail] = useState<WorkActivityDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState("");

  // Join modal
  const [joinModal, setJoinModal] = useState<{
    module: WorkActivityModule;
    candidate: WorkActivityCandidate;
    applyIntro: string;
    images: Array<{ url: string; fileInfo: NetEaseFileInfoDTO }>;
    uploadingImage: boolean;
    video: { url: string; fileName: string; size: number; fileInfo: NetEaseFileInfoDTO } | null;
    uploadingVideo: boolean;
    submitting: boolean;
    error: string;
  } | null>(null);

  const [toastMsg, setToastMsg] = useState("");
  const hasLoadedRef = useRef(false);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(""), 3400);
  }, []);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    setListError("");
    try {
      const res = await fetch("/api/mcdev/work-activity?action=list&start=0&span=50", {
        credentials: "same-origin",
      });
      const payload = (await res.json()) as {
        ok?: boolean;
        activities?: WorkActivitySummary[];
        count?: number;
        error?: string;
      };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || "获取作品活动列表失败");
      }
      setActivities(payload.activities || []);
      setTotalCount(payload.count ?? payload.activities?.length ?? 0);
    } catch (err) {
      setListError(err instanceof Error ? err.message : "获取作品活动列表失败");
    } finally {
      setLoadingList(false);
    }
  }, []);

  const loadDetail = useCallback(async (activityId: string) => {
    setLoadingDetail(true);
    setDetailError("");
    try {
      const res = await fetch(
        `/api/mcdev/work-activity?action=detail&activityId=${encodeURIComponent(activityId)}`,
        { credentials: "same-origin" },
      );
      const payload = (await res.json()) as {
        ok?: boolean;
        detail?: WorkActivityDetail;
        error?: string;
      };
      if (!res.ok || !payload.ok || !payload.detail) {
        throw new Error(payload.error || "加载活动详情失败");
      }
      setDetail(payload.detail);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "加载活动详情失败");
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    if (!active || hasLoadedRef.current) return;
    hasLoadedRef.current = true;
    void loadList();
  }, [active, loadList]);

  const openActivity = useCallback(
    (item: WorkActivitySummary) => {
      if (item.outerLinkEnable && item.outerLink) {
        window.open(item.outerLink, "_blank", "noopener,noreferrer");
        return;
      }
      setSelectedActivity(item);
      setDetail(null);
      void loadDetail(item.activityId);
    },
    [loadDetail],
  );

  const openCount = useMemo(
    () => activities.filter((a) => !a.deadline).length,
    [activities],
  );
  const endedCount = useMemo(
    () => activities.filter((a) => a.deadline).length,
    [activities],
  );

  const filteredActivities = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return activities.filter((a) => {
      if (filter === "open" && a.deadline) return false;
      if (filter === "ended" && !a.deadline) return false;
      if (q && !a.activityName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [activities, filter, searchText]);

  function openJoinModal(module: WorkActivityModule, candidate: WorkActivityCandidate) {
    if (candidate.advObtainNum > 0) {
      showToast(`「${candidate.itemName}」已参与广告计划，暂不可直接报名该活动`);
      return;
    }
    setJoinModal({
      module,
      candidate,
      applyIntro: "",
      images: [],
      uploadingImage: false,
      video: null,
      uploadingVideo: false,
      submitting: false,
      error: "",
    });
  }

  async function handleJoinImageSelect(file: File | undefined) {
    if (!file || !joinModal) return;
    if (joinModal.images.length >= 3) {
      setJoinModal((p) => (p ? { ...p, error: "最多上传 3 张宣传图片" } : null));
      return;
    }
    setJoinModal((p) => (p ? { ...p, uploadingImage: true, error: "" } : null));
    try {
      const uploaded = await uploadActivityMedia(file, "image");
      setJoinModal((p) =>
        p
          ? {
              ...p,
              uploadingImage: false,
              images: [...p.images, { url: uploaded.url, fileInfo: uploaded.fileInfo }],
            }
          : null,
      );
    } catch (err) {
      setJoinModal((p) =>
        p
          ? {
              ...p,
              uploadingImage: false,
              error: err instanceof Error ? err.message : "上传宣传图片失败",
            }
          : null,
      );
    }
  }

  async function handleJoinVideoSelect(file: File | undefined) {
    if (!file || !joinModal) return;
    setJoinModal((p) => (p ? { ...p, uploadingVideo: true, error: "" } : null));
    try {
      const uploaded = await uploadActivityMedia(file, "video");
      setJoinModal((p) =>
        p
          ? {
              ...p,
              uploadingVideo: false,
              video: {
                url: uploaded.url,
                fileName: uploaded.fileName || file.name,
                size: uploaded.size || file.size,
                fileInfo: uploaded.fileInfo,
              },
            }
          : null,
      );
    } catch (err) {
      setJoinModal((p) =>
        p
          ? {
              ...p,
              uploadingVideo: false,
              error: err instanceof Error ? err.message : "上传宣传视频失败",
            }
          : null,
      );
    }
  }

  async function submitJoinActivity() {
    if (!selectedActivity || !joinModal || joinModal.submitting) return;
    const plainIntro = joinModal.applyIntro.replace(/<[^>]*>/g, "").trim();
    if (!plainIntro && !joinModal.applyIntro.includes("<img")) {
      setJoinModal((p) => (p ? { ...p, error: "请填写作品介绍" } : null));
      return;
    }

    setJoinModal((p) => (p ? { ...p, submitting: true, error: "" } : null));
    try {
      const res = await fetch("/api/mcdev/work-activity", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "join",
          activityId: selectedActivity.activityId,
          moduleId: joinModal.module.moduleId,
          form: {
            itemId: joinModal.candidate.itemId,
            applyIntro: joinModal.applyIntro,
            images: joinModal.images.map((i) => i.fileInfo),
            video: joinModal.video
              ? { fileInfo: joinModal.video.fileInfo, size: joinModal.video.size }
              : null,
          },
        }),
        credentials: "same-origin",
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || "报名提交失败");
      }
      const itemName = joinModal.candidate.itemName;
      setJoinModal(null);
      showToast(`「${itemName}」已成功报名参加活动`);
      await loadDetail(selectedActivity.activityId);
    } catch (err) {
      setJoinModal((p) =>
        p
          ? {
              ...p,
              submitting: false,
              error: err instanceof Error ? err.message : "报名提交失败",
            }
          : null,
      );
    }
  }

  return (
    <Panel
      className="release-panel work-activity-panel"
      hidden={!active}
      eyebrow="Work Activity"
      title={selectedActivity ? selectedActivity.activityName : "作品活动"}
      titleNote={
        selectedActivity
          ? `${formatActivityDate(selectedActivity.beginAt)} 至 ${formatActivityDate(selectedActivity.endAt)}`
          : `共 ${totalCount} 期官方作品征集与专题活动`
      }
      action={
        <div className="release-head-tools">
          {selectedActivity ? (
            <>
              <button
                type="button"
                className="panel-tool"
                onClick={() => {
                  setSelectedActivity(null);
                  setDetail(null);
                }}
              >
                <ArrowLeft size={14} aria-hidden="true" />
                返回活动列表
              </button>
              <button
                type="button"
                className="panel-tool"
                disabled={loadingDetail}
                onClick={() => void loadDetail(selectedActivity.activityId)}
              >
                <RefreshCw
                  size={14}
                  className={loadingDetail ? "is-spinning" : ""}
                  aria-hidden="true"
                />
                刷新详情
              </button>
            </>
          ) : (
            <button
              type="button"
              className="panel-tool"
              disabled={loadingList}
              onClick={() => void loadList()}
            >
              <RefreshCw
                size={14}
                className={loadingList ? "is-spinning" : ""}
                aria-hidden="true"
              />
              刷新列表
            </button>
          )}
        </div>
      }
    >
      {!selectedActivity ? (
        /* LEVEL 1: ACTIVITY LIST */
        <>
          <div className="release-toolbar-stack">
            <div className="release-toolbar-row">
              <div className="release-status-pills" role="tablist" aria-label="活动状态筛选">
                <span className="release-filter-label">活动状态</span>
                {(
                  [
                    { key: "all", label: "全部活动", count: activities.length },
                    { key: "open", label: "进行中", count: openCount },
                    { key: "ended", label: "已结束", count: endedCount },
                  ] as const
                ).map((pill) => (
                  <button
                    key={pill.key}
                    type="button"
                    role="tab"
                    aria-selected={filter === pill.key}
                    className={`release-status-pill ${filter === pill.key ? "is-active" : ""}`}
                    onClick={() => setFilter(pill.key)}
                  >
                    <span>{pill.label}</span>
                    <em>{pill.count}</em>
                  </button>
                ))}
              </div>
              <div className="release-search-box">
                <Search size={14} aria-hidden="true" />
                <input
                  type="text"
                  placeholder="搜索活动名称…"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                />
                {searchText ? (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => setSearchText("")}
                  >
                    <X size={13} />
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          {listError ? (
            <div className="release-error-box">
              <AlertTriangle size={18} aria-hidden="true" />
              <div>
                <strong>读取作品活动列表失败</strong>
                <p>{listError}</p>
              </div>
              <button type="button" className="panel-tool" onClick={() => void loadList()}>
                重试
              </button>
            </div>
          ) : loadingList && activities.length === 0 ? (
            <div className="release-empty-state">
              <Loader2 size={24} className="is-spinning" aria-hidden="true" />
              <p>正在加载网易官方作品活动…</p>
            </div>
          ) : filteredActivities.length === 0 ? (
            <div className="release-empty-state">
              <Trophy size={28} aria-hidden="true" />
              <p>{searchText ? "未找到匹配的作品活动" : "暂无作品活动，敬请期待"}</p>
            </div>
          ) : (
            <div className="activity-card-list">
              {filteredActivities.map((item) => {
                const statusMeta = getActivityStatusMeta(item);
                return (
                  <article
                    key={item.activityId}
                    className={`release-item-card activity-card ${item.banner ? "has-banner" : ""}`}
                    onClick={() => openActivity(item)}
                  >
                    {item.banner ? (
                      <div className="activity-card-banner">
                        <img src={item.banner} alt={item.activityName} loading="lazy" />
                      </div>
                    ) : null}
                    <div className="activity-card-body">
                      <div className="activity-card-head">
                        <div className="activity-card-title-row">
                          <h3>{item.activityName}</h3>
                          {item.showNew ? (
                            <span className="release-status-badge is-info">
                              <Sparkles size={11} aria-hidden="true" />
                              最新
                            </span>
                          ) : null}
                          <span className={`release-status-badge is-${statusMeta.tone}`}>
                            {statusMeta.label}
                          </span>
                        </div>
                        <button
                          type="button"
                          className={`panel-tool ${item.deadline ? "" : "primary-tool"}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            openActivity(item);
                          }}
                        >
                          {item.outerLinkEnable && item.outerLink ? (
                            <>
                              <ExternalLink size={13} aria-hidden="true" />
                              打开活动页
                            </>
                          ) : item.deadline ? (
                            "查看公示"
                          ) : (
                            "立即参与"
                          )}
                        </button>
                      </div>

                      <div className="activity-card-time">
                        <CalendarDays size={13} aria-hidden="true" />
                        <span>
                          活动时间：{formatActivityDate(item.beginAt)} 至{" "}
                          {formatActivityDate(item.endAt)}
                        </span>
                        {item.applyEndAt && item.applyEndAt !== item.endAt ? (
                          <span>· 报名截止：{formatActivityDate(item.applyEndAt)}</span>
                        ) : null}
                      </div>

                      {item.activityInstruction ? (
                        <div
                          className="activity-card-desc mailbox-html-body"
                          dangerouslySetInnerHTML={{
                            __html: sanitizeMailHtml(item.activityInstruction),
                          }}
                        />
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      ) : (
        /* LEVEL 2: ACTIVITY DETAIL & MODULES */
        <>
          {detailError ? (
            <div className="release-error-box">
              <AlertTriangle size={18} aria-hidden="true" />
              <div>
                <strong>加载活动详情失败</strong>
                <p>{detailError}</p>
              </div>
              <button
                type="button"
                className="panel-tool"
                onClick={() => void loadDetail(selectedActivity.activityId)}
              >
                重试
              </button>
            </div>
          ) : loadingDetail && !detail ? (
            <div className="release-empty-state">
              <Loader2 size={24} className="is-spinning" aria-hidden="true" />
              <p>正在加载活动规则、分区与可报名作品…</p>
            </div>
          ) : detail ? (
            <div className="activity-detail-stack">
              <section className="release-section-card">
                <header className="release-section-head">
                  <h3>
                    <Trophy size={16} aria-hidden="true" />
                    {detail.deadline ? "活动公示" : "活动规则"}
                  </h3>
                  <span
                    className={`release-status-badge is-${getActivityStatusMeta(detail).tone}`}
                  >
                    {getActivityStatusMeta(detail).label}
                  </span>
                </header>
                {detail.activityDescription ? (
                  <div
                    className="activity-rule-html mailbox-html-body"
                    dangerouslySetInnerHTML={{
                      __html: sanitizeMailHtml(detail.activityDescription),
                    }}
                  />
                ) : (
                  <p className="release-hint-note">暂无活动详细规则说明。</p>
                )}
              </section>

              {detail.modules.map((mod) => (
                <section key={mod.moduleId} className="release-section-card">
                  <header className="release-section-head">
                    <h3>{mod.moduleName}</h3>
                    <span className="release-meta-chip">
                      可报名 {mod.candidates.length} · 审核中 {mod.reviewingItems.length} · 已参与{" "}
                      {mod.acceptedItems.length}
                    </span>
                  </header>

                  {mod.moduleDescription ? (
                    <div
                      className="activity-rule-html mailbox-html-body"
                      dangerouslySetInnerHTML={{
                        __html: sanitizeMailHtml(mod.moduleDescription),
                      }}
                    />
                  ) : null}

                  <div className="activity-module-columns">
                    {/* Column 1: Candidates */}
                    <div className="activity-module-col">
                      <div className="activity-col-head">
                        <strong>可参加活动的资源</strong>
                        <em>{detail.signEnd ? 0 : mod.candidates.length}</em>
                      </div>
                      {detail.signEnd ? (
                        <p className="activity-col-empty">报名时间已截止</p>
                      ) : mod.candidates.length === 0 ? (
                        <p className="activity-col-empty">暂无符合该分区条件的待报名作品</p>
                      ) : (
                        <ul className="activity-item-list">
                          {mod.candidates.map((cand) => (
                            <li key={cand.itemId} className="activity-item-row">
                              <div className="activity-item-main">
                                <span title={cand.itemName}>{cand.itemName}</span>
                                <small>
                                  {cand.priceLabel}
                                  {cand.advObtainNum > 0 ? " · 已含广告计划" : ""}
                                </small>
                              </div>
                              <button
                                type="button"
                                className="panel-tool release-act-btn is-accent"
                                disabled={cand.advObtainNum > 0}
                                title={
                                  cand.advObtainNum > 0
                                    ? "该作品已参与广告计划，不可直接报名"
                                    : "报名参加该分区活动"
                                }
                                onClick={() => openJoinModal(mod, cand)}
                              >
                                <Plus size={12} />
                                报名
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {/* Column 2: Reviewing */}
                    <div className="activity-module-col">
                      <div className="activity-col-head">
                        <strong>审核中资源</strong>
                        <em>{mod.reviewingItems.length}</em>
                      </div>
                      {mod.reviewingItems.length === 0 ? (
                        <p className="activity-col-empty">暂无审核中作品</p>
                      ) : (
                        <ul className="activity-item-list">
                          {mod.reviewingItems.map((item) => (
                            <li key={item.itemId || item.itemName} className="activity-item-row">
                              <div className="activity-item-main">
                                <span title={item.itemName}>{item.itemName}</span>
                              </div>
                              <span className="release-status-badge is-info">
                                <Clock3 size={11} aria-hidden="true" />
                                审核中
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {/* Column 3: Accepted */}
                    <div className="activity-module-col">
                      <div className="activity-col-head">
                        <strong>已参与活动</strong>
                        <em>{mod.acceptedItems.length}</em>
                      </div>
                      {mod.acceptedItems.length === 0 ? (
                        <p className="activity-col-empty">暂无已入选作品</p>
                      ) : (
                        <ul className="activity-item-list">
                          {mod.acceptedItems.map((item) => (
                            <li key={item.itemId || item.itemName} className="activity-item-row">
                              <div className="activity-item-main">
                                <span title={item.itemName}>{item.itemName}</span>
                              </div>
                              <span className="release-status-badge is-ok">
                                <CheckCircle2 size={11} aria-hidden="true" />
                                已参与
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </section>
              ))}
            </div>
          ) : null}
        </>
      )}

      {/* JOIN ACTIVITY MODAL */}
      {joinModal ? (
        <div
          className="mailbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="报名参加作品活动"
          onClick={(e) => {
            if (e.target === e.currentTarget && !joinModal.submitting) setJoinModal(null);
          }}
        >
          <div className="release-dialog lobby-editor-dialog">
            <header className="release-dialog-head">
              <h3>报名参加活动 · {joinModal.candidate.itemName}</h3>
              <button
                type="button"
                className="icon-button"
                disabled={joinModal.submitting}
                onClick={() => setJoinModal(null)}
              >
                <X size={16} />
              </button>
            </header>
            <div className="release-dialog-body">
              <p className="release-hint-note">
                报名分区：<strong>{joinModal.module.moduleName}</strong> · 作品 ID：
                {joinModal.candidate.itemId}。请按活动要求填写作品介绍并上传宣传素材。
              </p>

              <div className="release-field">
                <span>作品介绍 *</span>
                <PeRichTextEditor
                  value={joinModal.applyIntro}
                  onChange={(html) =>
                    setJoinModal((p) => (p ? { ...p, applyIntro: html } : null))
                  }
                  placeholder="介绍参赛作品的核心亮点、玩法特色与活动契合点…"
                  onUploadImage={async (file) => {
                    const uploaded = await uploadActivityMedia(file, "image");
                    return uploaded.url;
                  }}
                />
              </div>

              <div className="release-field">
                <span>用于宣传的图片（选填，最多 3 张，单张 ≤ 10MB）</span>
                <div className="activity-media-grid">
                  {joinModal.images.map((img, idx) => (
                    <div key={`${img.url}-${idx}`} className="activity-media-thumb">
                      <img src={img.url} alt={`宣传图 ${idx + 1}`} />
                      <button
                        type="button"
                        className="icon-button"
                        aria-label="移除宣传图"
                        onClick={() =>
                          setJoinModal((p) =>
                            p ? { ...p, images: p.images.filter((_, i) => i !== idx) } : null,
                          )
                        }
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                  {joinModal.images.length < 3 ? (
                    <label className="activity-media-add">
                      {joinModal.uploadingImage ? (
                        <Loader2 size={18} className="is-spinning" />
                      ) : (
                        <ImageIcon size={18} />
                      )}
                      <span>{joinModal.uploadingImage ? "上传中…" : "添加图片"}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        hidden
                        disabled={joinModal.uploadingImage || joinModal.submitting}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          void handleJoinImageSelect(f);
                        }}
                      />
                    </label>
                  ) : null}
                </div>
              </div>

              <div className="release-field">
                <span>用于宣传的视频（选填，16:9 MP4）</span>
                {joinModal.video ? (
                  <div className="activity-video-chip">
                    <Film size={15} aria-hidden="true" />
                    <span>
                      {joinModal.video.fileName}（{formatByteSize(joinModal.video.size)}）
                    </span>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="移除宣传视频"
                      onClick={() => setJoinModal((p) => (p ? { ...p, video: null } : null))}
                    >
                      <X size={14} />
                    </button>
                  </div>
                ) : (
                  <label className="panel-tool lobby-upload-btn" style={{ width: "fit-content" }}>
                    {joinModal.uploadingVideo ? (
                      <Loader2 size={13} className="is-spinning" />
                    ) : (
                      <Upload size={13} />
                    )}
                    {joinModal.uploadingVideo ? "视频上传中…" : "上传宣传视频"}
                    <input
                      type="file"
                      accept="video/mp4,video/quicktime,video/webm"
                      hidden
                      disabled={joinModal.uploadingVideo || joinModal.submitting}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        void handleJoinVideoSelect(f);
                      }}
                    />
                  </label>
                )}
              </div>

              {joinModal.error ? <p className="release-form-error">{joinModal.error}</p> : null}

              <div className="release-dialog-foot">
                <button
                  type="button"
                  className="panel-tool"
                  disabled={joinModal.submitting}
                  onClick={() => setJoinModal(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="panel-tool primary-tool"
                  disabled={
                    joinModal.submitting || joinModal.uploadingImage || joinModal.uploadingVideo
                  }
                  onClick={() => void submitJoinActivity()}
                >
                  {joinModal.submitting ? (
                    <Loader2 size={14} className="is-spinning" />
                  ) : (
                    <Send size={14} />
                  )}
                  确认报名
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
    </Panel>
  );
}
