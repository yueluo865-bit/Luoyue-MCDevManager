import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const page = await readFile(new URL("../app/mcdev/formatters.ts", import.meta.url), "utf8");
const route = await readFile(new URL("../app/api/mcdev/sync/route.ts", import.meta.url), "utf8");
const compile = (source) => ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;
function declarations(source, names) {
  const ast = ts.createSourceFile("source.tsx", source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
  return ast.statements.filter((statement) =>
    ts.isFunctionDeclaration(statement) ? names.includes(statement.name?.text) :
      ts.isVariableStatement(statement) && statement.declarationList.declarations.some((declaration) =>
        names.includes(declaration.name.getText(ast)),
      ),
  ).map((statement) => statement.getText(ast).replace(/^export\s+/, "")).join("\n");
}
const names = ["getShanghaiToday", "padDatePart", "parseDateLikeString", "getTimestampMs", "readTimestamp", "isWithinDateRange", "sortByTimeDesc", "communityTimeKeys"];
const dates = vm.runInNewContext(`${compile(declarations(page, names))}\n({${names.join(",")}})`);
const range = (record, includeUndated = true) => dates.isWithinDateRange(record, dates.communityTimeKeys, "2026-10-04", "2026-10-04", includeUndated);
const ok = (items) => ({ ok: true, status: 200, data: { data: { item: items } } });
async function readFeedback(results) {
  const calls = [];
  const getFeedback = vm.runInNewContext(`${compile(declarations(route, ["getFeedback"]))}\ngetFeedback`, {
    getItems: (result) => result.data?.data?.item ?? [],
    mcDevGetPaged: async (token, path, query, limit) => {
      calls.push({ path, query, limit });
      return results[calls.length - 1];
    },
  });
  const result = await getFeedback("fixture-only", "2026-10-04", "2026-10-04");
  return { result, calls };
}

test("feedback keeps valid timestamps even when an earlier time field is zero or invalid", () => {
  for (const time of ["2026-10-04 08:20:00", "2026/10/4 08:20:00", "10/4 08:20:00", 1791073200, 1791073200000]) {
    assert.equal(range({ publish_time: 0, create_time: "invalid", commit_time: time }), true);
  }
  assert.equal(range({ commitTime: "2026-10-04 10:00:00" }), true);
});

test("feedback date filtering respects Shanghai day boundaries and retains undated records", () => {
  assert.equal(range({ create_time: "2026-10-03T15:59:59Z" }), false);
  assert.equal(range({ create_time: "2026-10-03T16:00:00Z" }), true);
  assert.equal(range({ create_time: "2026-10-04T15:59:59Z" }), true);
  assert.equal(range({ create_time: "2026-10-04T16:00:00Z" }), false);
  assert.equal(range({ content: "Undated feedback" }), true);
  assert.equal(range({ content: "Undated comment" }, false), false);
  assert.equal([].filter(range).length, 0);
  assert.equal([{ create_time: "2026-10-03 09:00:00" }].filter(range).length, 0);
});

test("feedback dates sort newest first with undated records last", () => {
  const items = [
    { id: "undated" },
    { id: "older", create_time: "2026-10-04 08:20:00" },
    { id: "newer", create_time: 0, commit_time: "2026-10-04 10:20:00" },
  ];
  assert.deepEqual(Array.from(dates.sortByTimeDesc(items, dates.communityTimeKeys).map((item) => item.id)), ["newer", "older", "undated"]);
});

test("an empty dated feedback result is verified with an unfiltered request", async () => {
  const expected = ok([{ id: "feedback-fixture", create_time: "2026-10-04 08:20:00" }]);
  const { result, calls } = await readFeedback([ok([]), expected]);
  assert.equal(result, expected);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].query.start_date, "2026-10-04");
  assert.equal(calls[0].query.end_date, "2026-10-04");
  assert.equal(calls[1].query.start_date, undefined);
  assert.equal(calls[1].query.sort, "create_time");
});

test("nonempty feedback avoids extra requests; empty and error states remain distinguishable", async () => {
  const populated = ok([{ id: "feedback-fixture" }]);
  const direct = await readFeedback([populated]);
  assert.equal(direct.result, populated);
  assert.equal(direct.calls.length, 1);
  const empty = ok([]);
  assert.equal((await readFeedback([empty, empty])).result, empty);
  const error = { ok: false, status: 503, error: "Feedback unavailable" };
  assert.equal((await readFeedback([error, error])).result, error);
  assert.equal((await readFeedback([empty, error])).result, empty);
});
