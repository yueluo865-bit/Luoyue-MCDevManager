import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  markStoredAccountExpired,
  removeStoredAccount,
  sanitizeStoredAccountRecords,
  toSavedAccountSummaries,
  upsertStoredAccount,
  type SavedAccountSource,
  type SavedAccountSummary,
  type StoredAccountRecord,
} from "./saved-accounts";

const STORE_FILE_NAME = "saved-accounts.json";
const STORE_SCHEMA_VERSION = 1;

type StorePayload = {
  version: number;
  updatedAt: number;
  accounts: StoredAccountRecord[];
};

let mutationChain: Promise<unknown> = Promise.resolve();

function serializeMutation<T>(fn: () => Promise<T>): Promise<T> {
  const next = mutationChain.then(fn, fn);
  mutationChain = next.catch(() => undefined);
  return next;
}

export function resolveSavedAccountsFilePath(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  homeDir: string = os.homedir(),
): string {
  const explicitFile = String(env.LUOYUE_SAVED_ACCOUNTS_PATH || "").trim();
  if (explicitFile) return explicitFile;

  const dataDir = String(env.LUOYUE_DATA_DIR || "").trim();
  if (dataDir) {
    return path.join(dataDir, STORE_FILE_NAME);
  }

  if (platform === "win32") {
    const base = env.LOCALAPPDATA || env.APPDATA || homeDir;
    return path.join(base, "Luoyue-MCDevManager", STORE_FILE_NAME);
  }
  if (platform === "darwin") {
    return path.join(homeDir, "Library", "Application Support", "Luoyue-MCDevManager", STORE_FILE_NAME);
  }
  const xdgConfig = env.XDG_CONFIG_HOME || path.join(homeDir, ".config");
  return path.join(xdgConfig, "luoyue-mcdevmanager", STORE_FILE_NAME);
}

async function readRecordsUnlocked(): Promise<StoredAccountRecord[]> {
  const filePath = resolveSavedAccountsFilePath();
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<StorePayload> | StoredAccountRecord[] | null;
    if (Array.isArray(parsed)) {
      return sanitizeStoredAccountRecords(parsed);
    }
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.accounts)) {
      return sanitizeStoredAccountRecords(parsed.accounts);
    }
    return [];
  } catch {
    return [];
  }
}

async function writeRecordsUnlocked(records: StoredAccountRecord[]): Promise<void> {
  const filePath = resolveSavedAccountsFilePath();
  const dir = path.dirname(filePath);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const payload: StorePayload = {
    version: STORE_SCHEMA_VERSION,
    updatedAt: Date.now(),
    accounts: sanitizeStoredAccountRecords(records),
  };
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmpPath, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
  try {
    await rename(tmpPath, filePath);
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => undefined);
    throw err;
  }
  if (process.platform !== "win32") {
    await chmod(filePath, 0o600).catch(() => undefined);
  }
}

export async function listSavedAccounts(currentToken = ""): Promise<SavedAccountSummary[]> {
  const records = await readRecordsUnlocked();
  return toSavedAccountSummaries(records, currentToken);
}

export async function getSavedAccountById(id: string): Promise<StoredAccountRecord | null> {
  const cleanId = String(id || "").trim();
  if (!cleanId) return null;
  const records = await readRecordsUnlocked();
  return records.find((item) => item.id === cleanId) ?? null;
}

export async function recordSavedAccount(input: {
  token: string;
  userRaw: unknown;
  source?: SavedAccountSource;
  refreshOnly?: boolean;
}): Promise<{ active: SavedAccountSummary | null; accounts: SavedAccountSummary[] }> {
  const cleanToken = String(input.token || "").trim();
  if (!cleanToken) {
    return { active: null, accounts: await listSavedAccounts() };
  }
  return serializeMutation(async () => {
    const existing = await readRecordsUnlocked();
    const { records, active, changed } = upsertStoredAccount(existing, {
      token: cleanToken,
      userRaw: input.userRaw,
      source: input.source,
      refreshOnly: input.refreshOnly,
    });
    if (changed) {
      await writeRecordsUnlocked(records);
    }
    const summaries = toSavedAccountSummaries(records, cleanToken);
    return {
      active: summaries.find((item) => item.id === active.id) ?? null,
      accounts: summaries,
    };
  });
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
  return serializeMutation(async () => {
    const existing = await readRecordsUnlocked();
    const { records, changed } = markStoredAccountExpired(existing, { id });
    if (changed) {
      await writeRecordsUnlocked(records);
    }
    return toSavedAccountSummaries(records, currentToken);
  });
}

export async function markSavedAccountExpiredByTokenSafe(token: string): Promise<void> {
  const cleanToken = String(token || "").trim();
  if (!cleanToken) return;
  try {
    await serializeMutation(async () => {
      const existing = await readRecordsUnlocked();
      const { records, changed } = markStoredAccountExpired(existing, { token: cleanToken });
      if (changed) {
        await writeRecordsUnlocked(records);
      }
    });
  } catch {
    // Non-fatal persistence error
  }
}

export async function deleteSavedAccount(
  id: string,
  currentToken = "",
): Promise<{ removed: boolean; accounts: SavedAccountSummary[] }> {
  return serializeMutation(async () => {
    const existing = await readRecordsUnlocked();
    const { records, removed } = removeStoredAccount(existing, id);
    if (removed) {
      await writeRecordsUnlocked(records);
    }
    return { removed, accounts: toSavedAccountSummaries(records, currentToken) };
  });
}

export async function clearSavedAccounts(): Promise<SavedAccountSummary[]> {
  return serializeMutation(async () => {
    await writeRecordsUnlocked([]);
    return [];
  });
}
