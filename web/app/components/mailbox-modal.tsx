"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  CheckCheck,
  ChevronRight,
  ExternalLink,
  Inbox,
  Loader2,
  Mail,
  MailOpen,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  formatShanghaiDateTime,
  getMailTypeLabel,
  MAIL_TYPE_OPTIONS,
  sanitizeMailHtml,
  type MailCategoryCounts,
  type MailDetailData,
  type MailListData,
  type MailListItem,
  type MailTypeKey,
} from "../../lib/mcdev-mailbox-types";

const PAGE_SIZE = 20;

export function MailboxModal({
  open,
  onClose,
  onUnreadCountChange,
}: {
  open: boolean;
  onClose: () => void;
  onUnreadCountChange?: (count: number) => void;
}) {
  const [mailType, setMailType] = useState<MailTypeKey>("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");

  const [items, setItems] = useState<MailListItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [unreadTotal, setUnreadTotal] = useState(0);
  const [unreadByType, setUnreadByType] = useState<MailCategoryCounts>({
    system_notice: 0,
    important_notice: 0,
    review_notice: 0,
    issue_feedback: 0,
    notify: 0,
  });

  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [listError, setListError] = useState("");

  const [selectedMail, setSelectedMail] = useState<MailListItem | null>(null);
  const [detailCache, setDetailCache] = useState<Record<string, MailDetailData>>({});
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState("");

  const [isMutating, setIsMutating] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function showToast(msg: string) {
    setToastMsg(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(""), 2200);
  }

  const fetchList = useCallback(
    async (opts: {
      start: number;
      append: boolean;
      type: MailTypeKey;
      onlyUnread: boolean;
      title: string;
    }) => {
      if (opts.append) setIsLoadingMore(true);
      else setIsLoadingList(true);
      setListError("");

      try {
        const params = new URLSearchParams({
          action: "list",
          start: String(opts.start),
          span: String(PAGE_SIZE),
          initLoad: opts.append ? "false" : "true",
        });
        if (opts.type) params.set("mail_type", opts.type);
        if (opts.title.trim()) params.set("title", opts.title.trim());
        if (opts.onlyUnread) params.set("have_read", "false");

        const res = await fetch(`/api/mcdev/mailbox?${params.toString()}`, {
          credentials: "same-origin",
        });
        const payload = (await res.json()) as {
          ok?: boolean;
          list?: MailListData;
          error?: string;
        };
        if (!res.ok || !payload.ok || !payload.list) {
          throw new Error(payload.error || "获取邮件失败");
        }

        const list = payload.list;
        setItems((prev) => {
          if (!opts.append) return list.items;
          const seen = new Set(prev.map((m) => m.id));
          return [...prev, ...list.items.filter((m) => !seen.has(m.id))];
        });
        setTotalCount(list.count);
        if (!opts.type && !opts.title.trim() && !opts.onlyUnread) {
          setUnreadTotal(list.unreadCount);
          setUnreadByType(list.unreadMailCounts);
          onUnreadCountChange?.(list.unreadCount);
        } else if (list.unreadMailCounts) {
          setUnreadByType(list.unreadMailCounts);
        }
      } catch (error) {
        setListError(error instanceof Error ? error.message : "加载邮件列表失败");
      } finally {
        setIsLoadingList(false);
        setIsLoadingMore(false);
      }
    },
    [onUnreadCountChange],
  );

  // Load mail list when modal opens or filter changes
  useEffect(() => {
    if (!open) return;
    void fetchList({
      start: 0,
      append: false,
      type: mailType,
      onlyUnread: unreadOnly,
      title: appliedSearch,
    });
  }, [open, mailType, unreadOnly, appliedSearch, fetchList]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  async function handleOpenMail(mail: MailListItem) {
    setSelectedMail(mail);
    setDetailError("");

    const markLocallyRead = () => {
      if (mail.haveRead) return;
      setItems((prev) => prev.map((m) => (m.id === mail.id ? { ...m, haveRead: true } : m)));
      setSelectedMail((cur) => (cur && cur.id === mail.id ? { ...cur, haveRead: true } : cur));
      setUnreadTotal((prev) => {
        const next = Math.max(0, prev - 1);
        onUnreadCountChange?.(next);
        return next;
      });
      if (mail.mailType in unreadByType) {
        setUnreadByType((prev) => ({
          ...prev,
          [mail.mailType]: Math.max(
            0,
            prev[mail.mailType as keyof MailCategoryCounts] - 1,
          ),
        }));
      }
    };

    if (detailCache[mail.id]) {
      if (!mail.haveRead) {
        markLocallyRead();
        void fetch("/api/mcdev/mailbox", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "read", mailIds: [mail.id] }),
          credentials: "same-origin",
        });
      }
      return;
    }

    setIsLoadingDetail(true);
    try {
      const res = await fetch(
        `/api/mcdev/mailbox?action=detail&mailId=${encodeURIComponent(mail.id)}`,
        { credentials: "same-origin" },
      );
      const payload = (await res.json()) as {
        ok?: boolean;
        detail?: MailDetailData;
        error?: string;
      };
      if (!res.ok || !payload.ok || !payload.detail) {
        throw new Error(payload.error || "读取邮件正文失败");
      }
      setDetailCache((prev) => ({ ...prev, [mail.id]: payload.detail! }));
      if (!mail.haveRead) {
        markLocallyRead();
        void fetch("/api/mcdev/mailbox", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "read", mailIds: [mail.id] }),
          credentials: "same-origin",
        });
      }
    } catch (error) {
      setDetailError(error instanceof Error ? error.message : "读取邮件正文失败");
    } finally {
      setIsLoadingDetail(false);
    }
  }

  async function handleMarkAllRead() {
    if (isMutating) return;
    setIsMutating(true);
    try {
      const res = await fetch("/api/mcdev/mailbox", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "read_all" }),
        credentials: "same-origin",
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) throw new Error(payload.error || "操作失败");
      setItems((prev) => prev.map((m) => ({ ...m, haveRead: true })));
      setUnreadTotal(0);
      setUnreadByType({
        system_notice: 0,
        important_notice: 0,
        review_notice: 0,
        issue_feedback: 0,
        notify: 0,
      });
      onUnreadCountChange?.(0);
      showToast("已全部标记为已读");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "标记已读失败");
    } finally {
      setIsMutating(false);
    }
  }

  async function handleDeleteMails(ids: string[]) {
    if (!ids.length || isMutating) return;
    setIsMutating(true);
    try {
      const res = await fetch("/api/mcdev/mailbox", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "delete", mailIds: ids }),
        credentials: "same-origin",
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) throw new Error(payload.error || "删除失败");

      const idSet = new Set(ids);
      setItems((prev) => prev.filter((m) => !idSet.has(m.id)));
      setTotalCount((prev) => Math.max(0, prev - ids.length));
      if (selectedMail && idSet.has(selectedMail.id)) {
        setSelectedMail(null);
      }
      showToast(`已删除 ${ids.length} 封邮件`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "删除邮件失败");
    } finally {
      setIsMutating(false);
    }
  }

  const readIdsInView = useMemo(
    () => items.filter((m) => m.haveRead).map((m) => m.id),
    [items],
  );
  const selectedDetail = selectedMail ? detailCache[selectedMail.id] : null;
  const sanitizedDetailHtml = useMemo(
    () => (selectedDetail ? sanitizeMailHtml(selectedDetail.detail) : ""),
    [selectedDetail],
  );

  if (!open) return null;

  return (
    <div
      className="mailbox-backdrop is-mail-sheet"
      role="dialog"
      aria-modal="true"
      aria-label="网易开发者官方邮件"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`mailbox-modal ${selectedMail ? "is-viewing-detail" : ""}`}>
        <header className="mailbox-modal-head">
          <div className="mailbox-modal-title">
            <Mail size={19} aria-hidden="true" />
            <div>
              <h2>网易官方邮件</h2>
              <small>
                共 {totalCount} 封{unreadTotal > 0 ? ` · ${unreadTotal} 封未读` : " · 全部已读"}
              </small>
            </div>
          </div>

          <div className="mailbox-head-actions">
            <button
              type="button"
              className="panel-tool"
              disabled={isMutating || unreadTotal === 0}
              onClick={() => void handleMarkAllRead()}
              title="将全部官方邮件标记为已读"
            >
              <CheckCheck size={14} aria-hidden="true" />
              全部已读
            </button>
            <button
              type="button"
              className="panel-tool"
              disabled={isMutating || readIdsInView.length === 0}
              onClick={() => void handleDeleteMails(readIdsInView)}
              title="清理当前列表中已读邮件"
            >
              <Trash2 size={14} aria-hidden="true" />
              清理已读
            </button>
            <button
              type="button"
              className="panel-tool"
              disabled={isLoadingList}
              onClick={() =>
                void fetchList({
                  start: 0,
                  append: false,
                  type: mailType,
                  onlyUnread: unreadOnly,
                  title: appliedSearch,
                })
              }
            >
              <RefreshCw size={14} className={isLoadingList ? "is-spinning" : ""} aria-hidden="true" />
              刷新
            </button>
            <button
              type="button"
              className="icon-button mailbox-close-btn"
              aria-label="关闭邮件窗口"
              onClick={onClose}
            >
              <X size={17} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="mailbox-filter-bar">
          <div className="mailbox-type-pills" role="tablist" aria-label="邮件分类">
            {MAIL_TYPE_OPTIONS.map((opt) => {
              const unreadForTab =
                opt.key === ""
                  ? unreadTotal
                  : unreadByType[opt.key as keyof MailCategoryCounts] || 0;
              return (
                <button
                  key={opt.key || "all"}
                  type="button"
                  role="tab"
                  aria-selected={mailType === opt.key}
                  className={`mailbox-type-pill ${mailType === opt.key ? "is-active" : ""}`}
                  onClick={() => {
                    setMailType(opt.key);
                    setSelectedMail(null);
                  }}
                >
                  <span>{opt.label}</span>
                  {unreadForTab > 0 ? <em>{unreadForTab > 99 ? "99+" : unreadForTab}</em> : null}
                </button>
              );
            })}
          </div>

          <div className="mailbox-search-group">
            <label className="mailbox-unread-toggle">
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(e) => setUnreadOnly(e.target.checked)}
              />
              <span>仅看未读</span>
            </label>
            <form
              className="mailbox-search-form"
              onSubmit={(e) => {
                e.preventDefault();
                setAppliedSearch(searchInput.trim());
              }}
            >
              <Search size={14} aria-hidden="true" />
              <input
                type="text"
                placeholder="搜索邮件标题…"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
              {appliedSearch ? (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => {
                    setSearchInput("");
                    setAppliedSearch("");
                  }}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              ) : null}
            </form>
          </div>
        </div>

        <div className="mailbox-body">
          {/* Left: Mail list */}
          <div className="mailbox-list-pane">
            {listError ? (
              <div className="mailbox-empty is-error">
                <p>{listError}</p>
              </div>
            ) : isLoadingList && !items.length ? (
              <div className="mailbox-empty">
                <Loader2 size={20} className="is-spinning" aria-hidden="true" />
                <span>正在读取网易官方邮件…</span>
              </div>
            ) : !items.length ? (
              <div className="mailbox-empty">
                <Inbox size={24} aria-hidden="true" />
                <span>当前分类暂无邮件</span>
              </div>
            ) : (
              <>
                <div className="mailbox-list">
                  {items.map((mail) => {
                    const isSelected = selectedMail?.id === mail.id;
                    return (
                      <button
                        key={mail.id}
                        type="button"
                        className={`mailbox-item ${isSelected ? "is-selected" : ""} ${
                          !mail.haveRead ? "is-unread" : ""
                        }`}
                        onClick={() => void handleOpenMail(mail)}
                      >
                        <div className="mailbox-item-top">
                          <span className="mailbox-item-badge">
                            {!mail.haveRead ? <i className="mailbox-unread-dot" aria-hidden="true" /> : null}
                            {getMailTypeLabel(mail.mailType)}
                          </span>
                          <time>{formatShanghaiDateTime(mail.time)}</time>
                        </div>
                        <div className="mailbox-item-row">
                          <strong className="mailbox-item-title">{mail.title}</strong>
                          <ChevronRight size={15} className="mailbox-item-chevron" aria-hidden="true" />
                        </div>
                      </button>
                    );
                  })}
                </div>

                {items.length < totalCount ? (
                  <button
                    type="button"
                    className="panel-tool mailbox-load-more"
                    disabled={isLoadingMore}
                    onClick={() =>
                      void fetchList({
                        start: items.length,
                        append: true,
                        type: mailType,
                        onlyUnread: unreadOnly,
                        title: appliedSearch,
                      })
                    }
                  >
                    {isLoadingMore ? (
                      <Loader2 size={14} className="is-spinning" aria-hidden="true" />
                    ) : null}
                    加载更多（{items.length} / {totalCount}）
                  </button>
                ) : null}
              </>
            )}
          </div>

          {/* Right: Mail detail reader */}
          <div className="mailbox-detail-pane">
            {!selectedMail ? (
              <div className="mailbox-empty">
                <MailOpen size={28} aria-hidden="true" />
                <span>在左侧选择一封邮件查看正文</span>
              </div>
            ) : (
              <article className="mailbox-article">
                <div className="mailbox-mobile-nav">
                  <button
                    type="button"
                    className="mailbox-mobile-back"
                    aria-label="返回邮件列表"
                    onClick={() => setSelectedMail(null)}
                  >
                    <ArrowLeft size={16} aria-hidden="true" />
                    <span>返回列表</span>
                  </button>
                  <button
                    type="button"
                    className="panel-tool mailbox-mobile-del"
                    disabled={isMutating}
                    onClick={() => void handleDeleteMails([selectedMail.id])}
                    title="删除此邮件"
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    删除
                  </button>
                </div>
                <header className="mailbox-article-head">
                  <div>
                    <div className="mailbox-article-meta">
                      <span className="mailbox-item-badge">
                        {getMailTypeLabel(selectedMail.mailType)}
                      </span>
                      <span>发件人：{selectedDetail?.sender || "网易开发者平台"}</span>
                      <time>{formatShanghaiDateTime(selectedMail.time)}</time>
                    </div>
                    <h3>{selectedMail.title}</h3>
                  </div>
                  <button
                    type="button"
                    className="panel-tool mailbox-desktop-del"
                    disabled={isMutating}
                    onClick={() => void handleDeleteMails([selectedMail.id])}
                    title="删除此邮件"
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    删除
                  </button>
                </header>

                {isLoadingDetail ? (
                  <div className="mailbox-empty">
                    <Loader2 size={20} className="is-spinning" aria-hidden="true" />
                    <span>正在加载邮件正文…</span>
                  </div>
                ) : detailError ? (
                  <div className="mailbox-empty is-error">
                    <p>{detailError}</p>
                  </div>
                ) : (
                  <div className="mailbox-article-content">
                    <div
                      className="mailbox-html-body"
                      dangerouslySetInnerHTML={{ __html: sanitizedDetailHtml }}
                    />
                    {selectedDetail?.extraList.length ? (
                      <div className="mailbox-extras">
                        <strong>附加链接 / 附件</strong>
                        <ul>
                          {selectedDetail.extraList.map((extra, idx) => (
                            <li key={idx}>
                              {/^https?:\/\//i.test(extra) ? (
                                <a href={extra} target="_blank" rel="noopener noreferrer">
                                  <ExternalLink size={13} aria-hidden="true" />
                                  {extra}
                                </a>
                              ) : (
                                <span>{extra}</span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                )}
              </article>
            )}
          </div>
        </div>

        {toastMsg ? (
          <div className="selftest-toast" role="status" aria-live="polite">
            {toastMsg}
          </div>
        ) : null}
      </div>
    </div>
  );
}
