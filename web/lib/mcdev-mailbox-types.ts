export type MailTypeKey =
  | ""
  | "system_notice"
  | "important_notice"
  | "review_notice"
  | "issue_feedback"
  | "notify";

export interface MailTypeOption {
  key: MailTypeKey;
  label: string;
}

export const MAIL_TYPE_OPTIONS: MailTypeOption[] = [
  { key: "", label: "全部" },
  { key: "system_notice", label: "系统通知" },
  { key: "important_notice", label: "重要通知" },
  { key: "review_notice", label: "审核通知" },
  { key: "issue_feedback", label: "问题反馈" },
  { key: "notify", label: "提醒" },
];

export const MAIL_TYPE_LABELS: Record<string, string> = {
  system_notice: "系统通知",
  important_notice: "重要通知",
  review_notice: "审核通知",
  issue_feedback: "问题反馈",
  notify: "提醒",
};

export interface MailListItem {
  id: string;
  title: string;
  time: string;
  mailType: string;
  haveRead: boolean;
}

export interface MailCategoryCounts {
  system_notice: number;
  important_notice: number;
  review_notice: number;
  issue_feedback: number;
  notify: number;
}

export interface MailListData {
  items: MailListItem[];
  count: number;
  readCount: number;
  unreadCount: number;
  mailCounts: MailCategoryCounts;
  unreadMailCounts: MailCategoryCounts;
}

export interface MailDetailData {
  id: string;
  sender: string;
  detail: string;
  extraList: string[];
}

export function getMailTypeLabel(mailType: string): string {
  return MAIL_TYPE_LABELS[mailType] || mailType || "通知";
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatUtcMsAsShanghai(ms: number): string {
  const shifted = new Date(ms + 8 * 3_600_000);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())} ${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}:${pad2(shifted.getUTCSeconds())}`;
}

/**
 * Formats NetEase timestamps (ISO-8601 UTC with microseconds like
 * `2026-12-03T12:02:54.068000+00:00`, Unix seconds/ms, or local date strings)
 * cleanly into `YYYY-MM-DD HH:mm:ss` (Beijing time / UTC+8).
 */
export function formatShanghaiDateTime(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    const ms = raw > 1e12 ? raw : raw > 1e9 ? raw * 1000 : 0;
    return ms ? formatUtcMsAsShanghai(ms) : "";
  }
  const text = String(raw).trim();
  if (!text) return "";

  if (/^\d{10,13}$/.test(text)) {
    const num = Number(text);
    const ms = num > 1e12 ? num : num * 1000;
    return formatUtcMsAsShanghai(ms);
  }

  // ISO-8601 with explicit timezone offset (Z or ±HH:MM / ±HHMM)
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    const normalized = text.replace(/(\.\d{3})\d+/, "$1");
    const ms = Date.parse(normalized);
    if (Number.isFinite(ms)) return formatUtcMsAsShanghai(ms);
  }

  // Bare YYYY-MM-DD[T ]HH:mm:ss(.ffffff) without timezone -> already Beijing time
  const bareMatch = text.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\.\d+)?)?$/,
  );
  if (bareMatch) {
    const y = bareMatch[1];
    const m = pad2(Number(bareMatch[2]));
    const d = pad2(Number(bareMatch[3]));
    if (bareMatch[4] === undefined) return `${y}-${m}-${d}`;
    const hh = pad2(Number(bareMatch[4]));
    const mm = pad2(Number(bareMatch[5] ?? 0));
    const ss = pad2(Number(bareMatch[6] ?? 0));
    return `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
  }

  const parsed = Date.parse(text.replace(/(\.\d{3})\d+/, "$1"));
  if (Number.isFinite(parsed)) return formatUtcMsAsShanghai(parsed);

  return text;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Safely renders NetEase mail body HTML or plain text without allowing scripts,
 * iframes, event handlers, or javascript: URLs.
 */
export function sanitizeMailHtml(raw: string): string {
  const text = String(raw || "").trim();
  if (!text) return "<p>（此邮件无正文内容）</p>";

  const looksLikeHtml = /<\/?(p|div|br|span|a|ul|ol|li|b|strong|i|em|img|table|tr|td|th|h[1-6]|pre|blockquote)\b/i.test(
    text,
  );

  if (!looksLikeHtml) {
    const escaped = escapeHtml(text);
    const linked = escaped.replace(
      /(https?:\/\/[^\s<>"'()]+)/g,
      '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>',
    );
    return `<p>${linked.replace(/\r?\n/g, "<br />")}</p>`;
  }

  let cleaned = text
    .replace(/<(script|style|iframe|object|embed|form|input|button|textarea|meta|link|base)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<(script|style|iframe|object|embed|form|input|button|textarea|meta|link|base)\b[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\s(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, "")
    .replace(/\s(href|src)\s*=\s*javascript:[^\s>]+/gi, "");

  // Ensure external links open safely in new tab
  cleaned = cleaned.replace(/<a\b([^>]*)>/gi, (_m, attrs: string) => {
    const safeAttrs = attrs
      .replace(/\starget\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/\srel\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
    return `<a${safeAttrs} target="_blank" rel="noopener noreferrer">`;
  });

  return cleaned;
}
