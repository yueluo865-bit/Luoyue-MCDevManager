import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { createRequire } from "node:module";
import ts from "typescript";

const nodeRequire = createRequire(import.meta.url);

async function loadTsModule(relativePath, localModules = {}) {
  const source = await readFile(new URL(relativePath, import.meta.url), "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(localModules, id)) {
      return localModules[id];
    }
    return nodeRequire(id);
  };
  vm.runInNewContext(transpiled, {
    module: mod,
    exports: mod.exports,
    require: customRequire,
    process,
    URL,
    Date,
    console,
    setTimeout,
    clearTimeout,
  });
  return mod.exports;
}

const savedAccounts = await loadTsModule("../lib/saved-accounts.ts");
const savedAccountsStore = await loadTsModule("../lib/saved-accounts-store.ts", {
  "./saved-accounts": savedAccounts,
});

test("extractSavedAccountMeta parses developer payloads and rejects unsafe avatar URLs", () => {
  const parsed = savedAccounts.extractSavedAccountMeta({
    data: {
      user_id: 9527,
      urs: "creator_a@163.com",
      nickname: "落月工坊",
      provider_name: "落月工作室",
      headimg: "https://example.com/avatar.png",
      bill_type: "company_owned",
    },
  });
  assert.equal(parsed.id, "uid_9527");
  assert.equal(parsed.userId, "9527");
  assert.equal(parsed.urs, "creator_a@163.com");
  assert.equal(parsed.nickname, "落月工坊");
  assert.equal(parsed.avatarUrl, "https://example.com/avatar.png");
  assert.equal(parsed.isCompany, true);

  const unsafe = savedAccounts.extractSavedAccountMeta({
    urs: "safe@163.com",
    avatar_url: "javascript:alert(1)",
  });
  assert.equal(unsafe.avatarUrl, "");
  assert.match(unsafe.id, /^urs_[0-9a-f]{16}$/);
});

test("upsertStoredAccount deduplicates renewed tokens, sorts by recency, and caps list size", () => {
  let records = [];
  const t1 = 1_700_000_000_000;
  records = savedAccounts.upsertStoredAccount(records, {
    token: "NTES_SESS=tok_alpha_1",
    userRaw: { user_id: "101", nickname: "账号甲", urs: "alpha@163.com" },
    source: "official",
    now: t1,
  }).records;

  records = savedAccounts.upsertStoredAccount(records, {
    token: "NTES_SESS=tok_beta_1",
    userRaw: { user_id: "102", nickname: "账号乙", urs: "beta@163.com" },
    source: "cookie",
    now: t1 + 10_000,
  }).records;

  assert.deepEqual(
    [...records.map((r) => r.userId)],
    ["102", "101"],
  );

  // Re-login to account 101 with a renewed token -> updates in place, no duplicate, moves to top
  records = savedAccounts.upsertStoredAccount(records, {
    token: "NTES_SESS=tok_alpha_2",
    userRaw: { user_id: "101", nickname: "账号甲-新昵称", urs: "ALPHA@163.com" },
    source: "official",
    now: t1 + 20_000,
  }).records;
  assert.equal(records.length, 2);
  assert.equal(records[0].userId, "101");
  assert.equal(records[0].nickname, "账号甲-新昵称");
  assert.equal(records[0].token, "NTES_SESS=tok_alpha_2");
  assert.equal(records[0].addedAt, t1);

  // refreshOnly preserves original loginSource and skips churning timestamp within 5 minutes
  const refreshed = savedAccounts.upsertStoredAccount(records, {
    token: "NTES_SESS=tok_alpha_2",
    userRaw: { user_id: "101", nickname: "账号甲-新昵称", urs: "ALPHA@163.com" },
    source: "restored",
    now: t1 + 25_000,
    refreshOnly: true,
  });
  assert.equal(refreshed.changed, false);
  assert.equal(refreshed.active.loginSource, "official");

  // Cap at MAX_SAVED_ACCOUNTS (12)
  let capped = [];
  for (let i = 0; i < 16; i += 1) {
    capped = savedAccounts.upsertStoredAccount(capped, {
      token: `NTES_SESS=tok_${i}`,
      userRaw: { user_id: String(200 + i), nickname: `开发者${i}` },
      source: "cookie",
      now: t1 + i * 1000,
    }).records;
  }
  assert.equal(capped.length, savedAccounts.MAX_SAVED_ACCOUNTS);
  assert.equal(capped[0].userId, "215");
  assert.equal(capped.at(-1).userId, "204");
});

test("toSavedAccountSummaries never exposes raw token and computes isCurrent / expired cleanly", () => {
  let records = savedAccounts.upsertStoredAccount([], {
    token: "NTES_SESS=secret_value_a",
    userRaw: { user_id: "1", nickname: "主号", urs: "main@163.com" },
    source: "official",
    now: 1000,
  }).records;
  records = savedAccounts.upsertStoredAccount(records, {
    token: "NTES_SESS=secret_value_b",
    userRaw: { user_id: "2", nickname: "小号", urs: "alt@163.com" },
    source: "cookie",
    now: 2000,
  }).records;

  const marked = savedAccounts.markStoredAccountExpired(records, { token: "NTES_SESS=secret_value_a" });
  assert.equal(marked.changed, true);

  const summaries = savedAccounts.toSavedAccountSummaries(marked.records, "NTES_SESS=secret_value_b");
  assert.equal(summaries.length, 2);
  assert.equal(summaries[0].isCurrent, true);
  assert.equal(summaries[0].expired, false);
  assert.equal(summaries[1].isCurrent, false);
  assert.equal(summaries[1].expired, true);
  for (const s of summaries) {
    assert.equal("token" in s, false);
    assert.doesNotMatch(JSON.stringify(s), /secret_value_/);
  }
});

test("saved-accounts-store persists atomically with 0600 permissions and serializes concurrent writes", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "mcdev-saved-accounts-test-"));
  const filePath = path.join(tempDir, "saved-accounts.json");
  const prevPath = process.env.LUOYUE_SAVED_ACCOUNTS_PATH;
  process.env.LUOYUE_SAVED_ACCOUNTS_PATH = filePath;

  try {
    await Promise.all([
      savedAccountsStore.recordSavedAccount({
        token: "NTES_SESS=concurrent_1",
        userRaw: { user_id: "301", nickname: "并发号一", urs: "c1@163.com" },
        source: "official",
      }),
      savedAccountsStore.recordSavedAccount({
        token: "NTES_SESS=concurrent_2",
        userRaw: { user_id: "302", nickname: "并发号二", urs: "c2@163.com" },
        source: "cookie",
      }),
    ]);

    const list = await savedAccountsStore.listSavedAccounts("NTES_SESS=concurrent_2");
    assert.equal(list.length, 2);
    assert.equal(list.some((a) => a.userId === "301"), true);
    assert.equal(list.some((a) => a.userId === "302" && a.isCurrent), true);

    if (process.platform !== "win32") {
      const info = await stat(filePath);
      assert.equal(info.mode & 0o077, 0);
    }

    const expiredList = await savedAccountsStore.markSavedAccountExpiredById("uid_301");
    assert.equal(expiredList.find((a) => a.id === "uid_301")?.expired, true);

    const afterDelete = await savedAccountsStore.deleteSavedAccount("uid_301");
    assert.equal(afterDelete.removed, true);
    assert.equal(afterDelete.accounts.length, 1);

    const afterClear = await savedAccountsStore.clearSavedAccounts();
    assert.equal(afterClear.length, 0);
  } finally {
    if (prevPath === undefined) delete process.env.LUOYUE_SAVED_ACCOUNTS_PATH;
    else process.env.LUOYUE_SAVED_ACCOUNTS_PATH = prevPath;
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("resolveSavedAccountsFilePath honors LUOYUE_DATA_DIR and OS-specific defaults", () => {
  assert.equal(
    savedAccountsStore.resolveSavedAccountsFilePath({ LUOYUE_DATA_DIR: "/custom/data" }, "darwin", "/home/u"),
    path.join("/custom/data", "saved-accounts.json"),
  );
  assert.match(
    savedAccountsStore.resolveSavedAccountsFilePath({}, "darwin", "/Users/demo"),
    /Library\/Application Support\/Luoyue-MCDevManager\/saved-accounts\.json$/,
  );
  assert.match(
    savedAccountsStore.resolveSavedAccountsFilePath({ LOCALAPPDATA: "C:\\Local" }, "win32", "C:\\Users\\demo"),
    /Luoyue-MCDevManager[\\/]saved-accounts\.json$/,
  );
});

test("UI components wire account history switcher and open-source mascot asset", async () => {
  const [authGate, accountModal, settingsSrc, routeSrc, mascotInfo] = await Promise.all([
    readFile(new URL("../app/components/auth-gate.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/components/account-center-modal.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/income-settings.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/api/session/accounts/route.ts", import.meta.url), "utf8"),
    stat(new URL("../public/images/opensource-mascot.jpg", import.meta.url)),
  ]);

  assert.match(authGate, /最近登录账号/);
  assert.match(authGate, /onSwitchSavedAccount/);
  assert.match(accountModal, /本机已保存账号/);
  assert.match(accountModal, /登录其他账号/);
  assert.match(settingsSrc, /\/images\/opensource-mascot\.jpg/);
  assert.match(routeSrc, /isSameOriginLoopback/);
  assert.match(routeSrc, /setSessionCookie/);
  assert.equal(mascotInfo.isFile(), true);
  assert.ok(mascotInfo.size > 10_000);
});
