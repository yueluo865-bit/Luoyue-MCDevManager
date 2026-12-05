import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

async function loadMcdevLib() {
  const source = await readFile(new URL("../app/api/mcdev/_lib.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const module = { exports: {} };

  vm.runInNewContext(
    outputText,
    {
      console,
      clearTimeout,
      fetch,
      Headers,
      module,
      Request,
      Response,
      setTimeout,
      URL,
      exports: module.exports,
    },
    { filename: "app/api/mcdev/_lib.ts" },
  );

  return module.exports;
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test("settlement periods omit the trailing 9 calendar days of each month", async () => {
  const { getActiveSettlementPeriod, getPreviousSettlementPeriod, getSettlementPeriod } =
    await loadMcdevLib();
  const august31 = new Date("2026-08-31T04:00:00.000Z");
  const current = getActiveSettlementPeriod(august31);

  assert.deepEqual(plain(current), { start: "2026-08-23", end: "2026-09-21" });
  assert.deepEqual(plain(getPreviousSettlementPeriod(current)), {
    start: "2026-07-22",
    end: "2026-08-22",
  });
  const settlement = plain(getSettlementPeriod(august31));
  assert.deepEqual(
    {
      start: settlement.start,
      end: settlement.end,
      formula: settlement.formula,
    },
    {
      start: "2026-08-23",
      end: "2026-09-21",
      formula: "钻石数 × 0.01 × 0.34",
    },
  );
  assert.ok(Math.abs(settlement.rate - 0.0034) < Number.EPSILON);
});

test("period switches on the day after the current month cutoff", async () => {
  const { getActiveSettlementPeriod } = await loadMcdevLib();

  assert.deepEqual(plain(getActiveSettlementPeriod(new Date("2026-08-22T04:00:00.000Z"))), {
    start: "2026-07-22",
    end: "2026-08-22",
  });
  assert.deepEqual(plain(getActiveSettlementPeriod(new Date("2026-08-23T04:00:00.000Z"))), {
    start: "2026-08-23",
    end: "2026-09-21",
  });
});
