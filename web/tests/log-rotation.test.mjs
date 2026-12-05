import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { trimLogFileIfNeeded, trimProjectLogs } from "../scripts/log-rotation.mjs";

test("trimLogFileIfNeeded preserves inode and tail lines when exceeding maxBytes", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "luoyue-log-rotate-test-"));
  try {
    const filePath = path.join(dir, "AUTO-Luoyue.log");
    const lines = Array.from({ length: 120 }, (_, i) => `line-${String(i).padStart(3, "0")} ${"x".repeat(40)}`).join("\n") + "\n";
    await writeFile(filePath, lines, "utf8");
    const before = await stat(filePath);

    const noop = await trimLogFileIfNeeded(filePath, { maxBytes: before.size + 100, keepBytes: 256 });
    assert.equal(noop.trimmed, false);

    const trimmed = await trimLogFileIfNeeded(filePath, { maxBytes: 1024, keepBytes: 300 });
    assert.equal(trimmed.trimmed, true);

    const after = await stat(filePath);
    assert.equal(after.ino, before.ino);
    assert.ok(after.size < 1024);

    const content = await readFile(filePath, "utf8");
    assert.match(content, /^\[luoyue-log-rotate\] trimmed /);
    assert.match(content, /line-119 /);
    assert.doesNotMatch(content, /line-000 /);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("trimProjectLogs ignores missing files and trims oversized managed logs", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "luoyue-log-project-test-"));
  try {
    const filePath = path.join(dir, "AUTO-Luoyue.log");
    await writeFile(filePath, "hello\n".repeat(400), "utf8");
    const results = await trimProjectLogs(dir, { maxBytes: 512, keepBytes: 120 });
    const auto = results.find((entry) => entry.name === "AUTO-Luoyue.log");
    assert.equal(auto?.trimmed, true);
    const missing = results.find((entry) => entry.name === "AUTO-Luoyue-error.log");
    assert.equal(missing?.trimmed, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
