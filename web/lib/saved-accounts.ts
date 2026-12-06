export type SavedAccountSource =
  | "official"
  | "cookie"
  | "cached_webview"
  | "password"
  | "restored";

export interface SavedAccountSummary {
  id: string;
  userId: string;
  urs: string;
  nickname: string;
  providerName: string;
  avatarUrl: string;
  isCompany: boolean;
  loginSource: SavedAccountSource;
  lastLoginAt: number;
  addedAt: number;
  expired: boolean;
  isCurrent?: boolean;
}

export interface StoredAccountRecord extends SavedAccountSummary {
  token: string;
}

export const MAX_SAVED_ACCOUNTS = 12;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readFirstString(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === "string" && val.trim()) return val.trim();
    if (typeof val === "number" && Number.isFinite(val)) return String(val);
  }
  return "";
}

/**
 * Deterministic 64-bit hex fingerprint (no node:crypto import so this file stays
 * 100% isomorphic across Node.js server, Electron, Cloudflare Worker, and Android WebView).
 */
export function shortStableHash(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, "0")}${(h1 >>> 0).toString(16).padStart(8, "0")}`;
}

export function sanitizeAvatarUrl(raw: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    // Reject malformed URLs
  }
  return "";
}

export function normalizeSavedAccountSource(
  raw: unknown,
  fallback: SavedAccountSource = "cookie",
): SavedAccountSource {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "official" || s === "webview") return "official";
  if (s === "cached_webview") return "cached_webview";
  if (s === "cookie") return "cookie";
  if (s === "password") return "password";
  if (s === "restored") return "restored";
  return fallback;
}

export function extractSavedAccountMeta(
  userRaw: unknown,
  fallbackTokenSeed = "",
): {
  id: string;
  userId: string;
  urs: string;
  nickname: string;
  providerName: string;
  avatarUrl: string;
  isCompany: boolean;
} {
  const root = asRecord(userRaw);
  const nested = root.data && typeof root.data === "object" && !Array.isArray(root.data)
    ? asRecord(root.data)
    : root;
  const rec = Object.keys(nested).length > 0 ? nested : root;

  const userId = readFirstString(rec, ["user_id", "userId", "uid", "id", "_id"]);
  const urs = readFirstString(rec, ["urs", "username", "email", "account"]);
  const providerName = readFirstString(rec, ["provider_name", "providerName", "company_name", "companyName"]);
  const nickname =
    readFirstString(rec, ["nickname", "nick_name", "name", "developer_name", "username", "urs"]) ||
    providerName ||
    (userId ? `开发者 ${userId}` : "已登录开发者");
  const avatarUrl = sanitizeAvatarUrl(
    readFirstString(rec, ["headimg", "head_img", "avatar", "avatar_url", "avatarUrl", "icon_url", "icon"]),
  );
  const billType = readFirstString(rec, ["bill_type", "pay_type", "settlement_type"]);
  const isCompany = Boolean(rec.is_company || rec.isCompany || billType === "company_owned");

  let id = "";
  if (userId) {
    id = `uid_${userId.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  } else if (urs) {
    id = `urs_${shortStableHash(urs.toLowerCase())}`;
  } else if (fallbackTokenSeed) {
    id = `tok_${shortStableHash(fallbackTokenSeed)}`;
  } else {
    id = `nick_${shortStableHash(nickname)}`;
  }

  return {
    id,
    userId,
    urs,
    nickname,
    providerName,
    avatarUrl,
    isCompany,
  };
}

export function sanitizeStoredAccountRecords(raw: unknown): StoredAccountRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredAccountRecord[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    const rec = asRecord(item);
    const token = typeof rec.token === "string" ? rec.token.trim() : "";
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    if (!token || !id || seenIds.has(id)) continue;
    seenIds.add(id);
    const now = Date.now();
    const lastLoginAt =
      typeof rec.lastLoginAt === "number" && Number.isFinite(rec.lastLoginAt) && rec.lastLoginAt > 0
        ? rec.lastLoginAt
        : now;
    const addedAt =
      typeof rec.addedAt === "number" && Number.isFinite(rec.addedAt) && rec.addedAt > 0
        ? rec.addedAt
        : lastLoginAt;
    out.push({
      id,
      userId: typeof rec.userId === "string" ? rec.userId.trim() : "",
      urs: typeof rec.urs === "string" ? rec.urs.trim() : "",
      nickname:
        typeof rec.nickname === "string" && rec.nickname.trim()
          ? rec.nickname.trim()
          : "已登录开发者",
      providerName: typeof rec.providerName === "string" ? rec.providerName.trim() : "",
      avatarUrl: sanitizeAvatarUrl(typeof rec.avatarUrl === "string" ? rec.avatarUrl : ""),
      isCompany: Boolean(rec.isCompany),
      loginSource: normalizeSavedAccountSource(rec.loginSource, "cookie"),
      lastLoginAt,
      addedAt,
      expired: Boolean(rec.expired),
      token,
    });
  }
  return out
    .sort((a, b) => b.lastLoginAt - a.lastLoginAt)
    .slice(0, MAX_SAVED_ACCOUNTS);
}

export function upsertStoredAccount(
  existing: StoredAccountRecord[],
  input: {
    token: string;
    userRaw: unknown;
    source?: SavedAccountSource;
    now?: number;
    /** When true (e.g. GET /api/session/me), preserve original loginSource and avoid bumping lastLoginAt on rapid polls. */
    refreshOnly?: boolean;
  },
): { records: StoredAccountRecord[]; active: StoredAccountRecord; changed: boolean } {
  const token = String(input.token || "").trim();
  const now = typeof input.now === "number" && Number.isFinite(input.now) ? input.now : Date.now();
  const meta = extractSavedAccountMeta(input.userRaw, token);
  const incomingSource = input.source ?? "cookie";

  const ursLower = meta.urs.toLowerCase();
  const matchIdx = existing.findIndex((item) => {
    if (meta.userId && item.userId && item.userId === meta.userId) return true;
    if (ursLower && item.urs && item.urs.toLowerCase() === ursLower) return true;
    if (item.id === meta.id) return true;
    if (token && item.token === token) return true;
    return false;
  });

  const prev = matchIdx >= 0 ? existing[matchIdx] : null;
  const stableId = meta.userId
    ? meta.id
    : prev?.userId
      ? prev.id
      : meta.urs
        ? meta.id
        : prev?.id || meta.id;

  const nextNickname = meta.nickname || prev?.nickname || "已登录开发者";
  const nextUserId = meta.userId || prev?.userId || "";
  const nextUrs = meta.urs || prev?.urs || "";
  const nextProviderName = meta.providerName || prev?.providerName || "";
  const nextAvatarUrl = meta.avatarUrl || prev?.avatarUrl || "";
  const nextIsCompany = meta.isCompany || Boolean(prev?.isCompany);
  const nextSource: SavedAccountSource =
    input.refreshOnly && prev ? prev.loginSource : incomingSource;
  const nextLastLoginAt =
    input.refreshOnly && prev && now - prev.lastLoginAt < 5 * 60 * 1000
      ? prev.lastLoginAt
      : now;

  const active: StoredAccountRecord = {
    id: stableId,
    userId: nextUserId,
    urs: nextUrs,
    nickname: nextNickname,
    providerName: nextProviderName,
    avatarUrl: nextAvatarUrl,
    isCompany: nextIsCompany,
    loginSource: nextSource,
    lastLoginAt: nextLastLoginAt,
    addedAt: prev?.addedAt ?? now,
    expired: false,
    token,
  };

  const unchanged =
    Boolean(prev) &&
    matchIdx === 0 &&
    prev!.id === active.id &&
    prev!.token === active.token &&
    prev!.userId === active.userId &&
    prev!.urs === active.urs &&
    prev!.nickname === active.nickname &&
    prev!.providerName === active.providerName &&
    prev!.avatarUrl === active.avatarUrl &&
    prev!.isCompany === active.isCompany &&
    prev!.loginSource === active.loginSource &&
    prev!.expired === false &&
    prev!.lastLoginAt === active.lastLoginAt;

  // Also deduplicate any secondary stale entry that shares the same token or userId
  const remaining = existing.filter((item, idx) => {
    if (idx === matchIdx) return false;
    if (item.id === active.id) return false;
    if (active.userId && item.userId && item.userId === active.userId) return false;
    if (active.urs && item.urs && item.urs.toLowerCase() === active.urs.toLowerCase()) return false;
    if (token && item.token === token) return false;
    return true;
  });

  const records = [active, ...remaining]
    .sort((a, b) => b.lastLoginAt - a.lastLoginAt)
    .slice(0, MAX_SAVED_ACCOUNTS);

  return {
    records,
    active,
    changed: !unchanged || remaining.length !== existing.length - (matchIdx >= 0 ? 1 : 0),
  };
}

export function markStoredAccountExpired(
  existing: StoredAccountRecord[],
  target: { id?: string; token?: string },
): { records: StoredAccountRecord[]; changed: boolean } {
  const id = String(target.id || "").trim();
  const token = String(target.token || "").trim();
  if (!id && !token) return { records: existing, changed: false };
  let changed = false;
  const records = existing.map((item) => {
    const matched = (id && item.id === id) || (token && item.token === token);
    if (matched && !item.expired) {
      changed = true;
      return { ...item, expired: true };
    }
    return item;
  });
  return { records, changed };
}

export function removeStoredAccount(
  existing: StoredAccountRecord[],
  id: string,
): { records: StoredAccountRecord[]; removed: boolean } {
  const cleanId = String(id || "").trim();
  if (!cleanId) return { records: existing, removed: false };
  const records = existing.filter((item) => item.id !== cleanId);
  return { records, removed: records.length !== existing.length };
}

export function toSavedAccountSummaries(
  records: StoredAccountRecord[],
  currentToken = "",
): SavedAccountSummary[] {
  const cleanToken = String(currentToken || "").trim();
  return [...records]
    .sort((a, b) => b.lastLoginAt - a.lastLoginAt)
    .slice(0, MAX_SAVED_ACCOUNTS)
    .map((item) => ({
      id: item.id,
      userId: item.userId,
      urs: item.urs,
      nickname: item.nickname,
      providerName: item.providerName,
      avatarUrl: item.avatarUrl,
      isCompany: item.isCompany,
      loginSource: item.loginSource,
      lastLoginAt: item.lastLoginAt,
      addedAt: item.addedAt,
      expired: item.expired,
      isCurrent: Boolean(cleanToken && item.token === cleanToken),
    }));
}

export function formatAccountSubtitle(account: Pick<SavedAccountSummary, "urs" | "providerName" | "userId" | "nickname">): string {
  if (account.urs) return account.urs;
  if (account.providerName && account.providerName !== account.nickname) return account.providerName;
  if (account.userId) return `ID ${account.userId}`;
  return "网易开发者账号";
}

export function formatLoginSourceLabel(source: SavedAccountSource): string {
  switch (source) {
    case "official":
    case "cached_webview":
      return "官方窗口";
    case "cookie":
      return "Cookie";
    case "password":
      return "账号密码";
    case "restored":
      return "本地会话";
    default:
      return "本地会话";
  }
}

export function formatRelativeLoginTime(timestampMs: number, now = Date.now()): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return "";
  const diffSec = Math.max(0, Math.floor((now - timestampMs) / 1000));
  if (diffSec < 60) return "刚刚";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay === 1) return "昨天";
  if (diffDay < 30) return `${diffDay} 天前`;
  const d = new Date(timestampMs);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}/${dd}`;
}

export function getAccountInitials(nickname: string): string {
  const clean = String(nickname || "").trim();
  if (!clean) return "开";
  const chars = Array.from(clean.replace(/^[\s🌙✨⭐★☆•·_-]+/, "") || clean);
  const first = chars[0] || "开";
  if (/^[a-zA-Z0-9]$/.test(first) && chars[1] && /^[a-zA-Z0-9]$/.test(chars[1])) {
    return `${first}${chars[1]}`.toUpperCase();
  }
  return first.toUpperCase();
}
