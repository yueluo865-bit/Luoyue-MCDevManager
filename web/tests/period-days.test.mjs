import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const source = await readFile(new URL("../app/api/mcdev/period-profit/route.ts", import.meta.url), "utf8");
const compile = (text) => ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const module = { exports: {} };
const success = (data) => ({ ok: true, data: { data } });
const detailCalls = [];
const lib = {
  asRecord: (value) => value && typeof value === "object" ? value : {},
  extractData: (value) => value.data,
  getItems: (result) => result.data.data,
  readString: (record, keys, fallback = "") => String(keys.map((key) => record[key]).find((value) => value !== undefined) ?? fallback),
  readNumber: (record, keys) => Number(keys.map((key) => record[key]).find((value) => value !== undefined) ?? 0),
  LOBBY_DIAMOND_TO_CASH_RATE: .0033,
  mcDevGet: async (_token, path) => path === "items/categories/pe/new"
    ? (detailCalls.push(path), success({ first_online_time: "2026-10-03 09:15:00", online_time: "2026-10-14 10:00:00", update_time: "2026-10-18 10:00:00" }))
    : path.includes("day_detail")
    ? success(Array.from({ length: 27 }, (_, index) => ({ iid: "new", dateid: `202609${String(index + 1).padStart(2, "0")}`, diamond: 0 })))
    : success({ total_diamonds: 100 }),
};
vm.runInNewContext(compile(source) + "\nObject.assign(exports, { normalizeListingDay, readListingDay, getModuleStatisticsDays, getResourceSeeds, getLobbySeeds, getLobbyCandidateSeeds, getPeriodModules, getLobbyModules, getPeriodResult });", { module, exports: module.exports, require: () => lib, URL, Date, Intl });
const api = module.exports;
const range = { startYmd: "20260922", endYmd: "20261019" };

test("statistics days intersect listing date with the actual query range inclusively", () => {
  for (const [listed, expected] of [["20260901", 28], ["20260922", 28], ["20261001", 19], ["20261019", 1], ["20261020", 0], [undefined, null]]) {
    assert.equal(api.getModuleStatisticsDays(listed, range), expected);
  }
  assert.equal(api.getModuleStatisticsDays("20240228", { startYmd: "20240221", endYmd: "20240229" }), 2);
  assert.equal(api.getModuleStatisticsDays("20260101", { startYmd: "20251223", endYmd: "20260122" }), 22);
});

test("listing dates validate calendars and normalize timestamps into Shanghai days", () => {
  for (const value of ["2026-10-01", "2026/10/01 08:00:00", "2026/10/1", "20261001", 20261001]) assert.equal(api.normalizeListingDay(value), "20261001");
  const timestamp = Date.parse("2026-09-30T16:30:00Z");
  for (const value of [timestamp, timestamp / 1000, String(timestamp), "2026-09-30T16:30:00Z"]) assert.equal(api.normalizeListingDay(value), "20261001");
  for (const value of [null, undefined, 0, "", "invalid", "2026-02-30", "2026-13-01"]) assert.equal(api.normalizeListingDay(value), undefined);
  assert.equal(api.readListingDay({ create_time: "2026-01-01", update_time: "2026-01-02" }), undefined);
  assert.equal(api.readListingDay({ publish_time: "2026-10-14", online_time: "2026-10-14" }), undefined);
  assert.equal(api.readListingDay({ first_online_time: "2026-09-23", publish_time: "2026-10-01" }), "20260923");
});

test("lobby summary candidates retain their own listing date or resource metadata when absent", () => {
  const resources = api.getResourceSeeds(success([{ item_id: "new", item_name: "New", first_online_time: "2026-10-01" }]), "pe");
  const lobby = api.getLobbySeeds(success([{ item_id: "new", item_name: "Lobby" }]));
  assert.equal(api.getLobbyCandidateSeeds(lobby, resources)[0].listedOn, "20261001");
  lobby[0].listedOn = "20261003";
  assert.equal(api.getLobbyCandidateSeeds(lobby, resources)[0].listedOn, "20261003");
});

test("version updates never reset the first listing and no per-resource date is hardcoded", () => {
  const listed = api.readListingDay({ first_online_time: "2026-10-03", publish_time: "2026-10-14", update_time: "2026-10-18" });
  assert.equal(listed, "20261003");
  assert.equal(api.getModuleStatisticsDays(listed, range), 17);
  assert.equal(api.readListingDay({ publish_time: "2026-10-14", update_time: "2026-10-18" }), undefined);
  assert.doesNotMatch(source, /4690313716518480661|return "20261001"/);
});

test("zero-filled analysis rows do not inflate listing days and lobby does not assume the full cycle", async () => {
  const seed = { itemId: "new", itemName: "New", platform: "pe", source: "resource", listedOn: "20261001" };
  const official = await api.getPeriodModules("fixture", [seed], range);
  const lobby = await api.getLobbyModules("fixture", [{ ...seed, source: "lobby" }], range);
  assert.equal(official[0].days, 19);
  assert.equal(lobby[0].days, 19);
  const unknown = await api.getLobbyModules("fixture", [{ ...seed, listedOn: undefined }], range);
  assert.equal(unknown[0].days, null);
  assert.equal(lobby[0].flowDiamonds, 100);
});

test("resource details provide the first listing once per request, shared across sources and periods", async () => {
  detailCalls.length = 0;
  const cache = new Map();
  const seed = { itemId: "new", itemName: "New", platform: "pe", source: "resource" };
  const lobby = { ...seed, source: "lobby" };
  const result = await api.getPeriodResult("fixture", { dateRange: range }, [seed], [lobby], false, cache);
  assert.equal(result.modules.find((item) => item.source === "lobby").days, 17);
  assert.equal(result.modules.find((item) => item.source === "lobby").listedOn, "20261003");
  const earlier = await api.getPeriodResult("fixture", { dateRange: { startYmd: "20260823", endYmd: "20260921" } }, [seed], [lobby], false, cache);
  assert.equal(earlier.modules.find((item) => item.source === "lobby").days, 0);
  assert.equal(detailCalls.length, 1);
});
