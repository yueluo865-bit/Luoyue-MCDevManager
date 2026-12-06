import {
  markStoredAccountExpired,
  removeStoredAccount,
  sanitizeStoredAccountRecords,
  toSavedAccountSummaries,
  upsertStoredAccount,
  type SavedAccountSource,
  type SavedAccountSummary,
  type StoredAccountRecord,
} from "../lib/saved-accounts";

export const STORAGE_ACCOUNTS_FALLBACK_KEY = "mcdev_android_saved_accounts_v1";

type AndroidAccountsBridge = {
  getSavedAccountsJson?: () => string;
  saveSavedAccountsJson?: (json: string) => void;
};

function getAndroidBridge(): AndroidAccountsBridge | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as unknown as { AndroidBridge?: AndroidAccountsBridge }).AndroidBridge;
  return candidate ?? null;
}

function readRecords(): StoredAccountRecord[] {
  const bridge = getAndroidBridge();
  let raw = "";
  if (bridge?.getSavedAccountsJson) {
    try {
      raw = bridge.getSavedAccountsJson() || "";
    } catch {
      raw = "";
    }
  }
  if (!raw && typeof window !== "undefined") {
    try {
      raw = window.localStorage.getItem(STORAGE_ACCOUNTS_FALLBACK_KEY) || "";
    } catch {
      raw = "";
    }
  }
  if (!raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as { accounts?: unknown } | unknown[];
    if (Array.isArray(parsed)) return sanitizeStoredAccountRecords(parsed);
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.accounts)) {
      return sanitizeStoredAccountRecords(parsed.accounts);
    }
    return [];
  } catch {
    return [];
  }
}

function writeRecords(records: StoredAccountRecord[]): void {
  const clean = sanitizeStoredAccountRecords(records);
  const serialized = JSON.stringify({
    version: 1,
    updatedAt: Date.now(),
    accounts: clean,
  });
  const bridge = getAndroidBridge();
  if (bridge?.saveSavedAccountsJson) {
    try {
      bridge.saveSavedAccountsJson(serialized);
      return;
    } catch {
      // Fall through to localStorage fallback
    }
  }
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_ACCOUNTS_FALLBACK_KEY, serialized);
    } catch {
      // Ignore storage quota errors
    }
  }
}

export async function listSavedAccounts(currentToken = ""): Promise<SavedAccountSummary[]> {
  return toSavedAccountSummaries(readRecords(), currentToken);
}

export async function getSavedAccountById(id: string): Promise<StoredAccountRecord | null> {
  const cleanId = String(id || "").trim();
  if (!cleanId) return null;
  return readRecords().find((item) => item.id === cleanId) ?? null;
}

export async function recordSavedAccount(input: {
  token: string;
  userRaw: unknown;
  source?: SavedAccountSource;
  refreshOnly?: boolean;
}): Promise<{ active: SavedAccountSummary | null; accounts: SavedAccountSummary[] }> {
  const cleanToken = String(input.token || "").trim();
  if (!cleanToken) {
    return { active: null, accounts: toSavedAccountSummaries(readRecords()) };
  }
  const existing = readRecords();
  const { records, active, changed } = upsertStoredAccount(existing, {
    token: cleanToken,
    userRaw: input.userRaw,
    source: input.source,
    refreshOnly: input.refreshOnly,
  });
  if (changed) {
    writeRecords(records);
  }
  const summaries = toSavedAccountSummaries(records, cleanToken);
  return {
    active: summaries.find((item) => item.id === active.id) ?? null,
    accounts: summaries,
  };
}

export async function recordSavedAccountSafe(input: {
  token: string;
  userRaw: unknown;
  source?: SavedAccountSource;
  refreshOnly?: boolean;
}): Promise<SavedAccountSummary[]> {
  try {
    const result = await recordSavedAccount(input);
    return result.accounts;
  } catch {
    return [];
  }
}

export async function markSavedAccountExpiredById(
  id: string,
  currentToken = "",
): Promise<SavedAccountSummary[]> {
  const existing = readRecords();
  const { records, changed } = markStoredAccountExpired(existing, { id });
  if (changed) {
    writeRecords(records);
  }
  return toSavedAccountSummaries(records, currentToken);
}

export async function markSavedAccountExpiredByTokenSafe(token: string): Promise<void> {
  const cleanToken = String(token || "").trim();
  if (!cleanToken) return;
  try {
    const existing = readRecords();
    const { records, changed } = markStoredAccountExpired(existing, { token: cleanToken });
    if (changed) {
      writeRecords(records);
    }
  } catch {
    // Non-fatal
  }
}

export async function deleteSavedAccount(
  id: string,
  currentToken = "",
): Promise<{ removed: boolean; accounts: SavedAccountSummary[] }> {
  const existing = readRecords();
  const { records, removed } = removeStoredAccount(existing, id);
  if (removed) {
    writeRecords(records);
  }
  return { removed, accounts: toSavedAccountSummaries(records, currentToken) };
}

export async function clearSavedAccounts(): Promise<SavedAccountSummary[]> {
  writeRecords([]);
  return [];
}
