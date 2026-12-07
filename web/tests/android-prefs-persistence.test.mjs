import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

test("android-spa pre-paint script hydrates persisted preferences from AndroidBridge without invalid palette defaults", async () => {
  const html = await readFile(new URL("../android-spa/index.html", import.meta.url), "utf8");
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, "index.html should contain inline init script");
  const initScript = scriptMatch[1];

  const store = new Map();
  const dataset = {};
  const nativeSnapshot = JSON.stringify({
    _v: 1,
    updatedAt: 1700000000000,
    data: {
      "luoyue-color-theme": "dark",
      "luoyue-ui-style": "windows",
      "luoyue-apple-palette": "warm",
      "luoyue-income-display-ratio": "0.65",
      "luoyue-include-lobby-stats": "1",
      luoyue_festival_decor_v1: '{"enabled":true,"theme":"christmas"}',
    },
  });

  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => {
      store.set(String(k), String(v));
    },
    removeItem: (k) => {
      store.delete(String(k));
    },
  };

  vm.runInNewContext(initScript, {
    window: {
      AndroidBridge: { getWebPrefsJson: () => nativeSnapshot },
      matchMedia: () => ({ matches: false }),
    },
    localStorage,
    document: { documentElement: { dataset } },
  });

  assert.equal(store.get("luoyue-income-display-ratio"), "0.65");
  assert.equal(store.get("luoyue-include-lobby-stats"), "1");
  assert.equal(store.get("luoyue-ui-style"), "windows");
  assert.equal(dataset.theme, "dark");
  assert.equal(dataset.uiStyle, "windows");
  assert.equal(dataset.applePalette, undefined);

  // Default apple style with default palette should not emit bogus "blue"
  const emptyStore = new Map();
  const emptyDataset = {};
  vm.runInNewContext(initScript, {
    window: { matchMedia: () => ({ matches: false }) },
    localStorage: {
      getItem: (k) => (emptyStore.has(k) ? emptyStore.get(k) : null),
      setItem: (k, v) => emptyStore.set(k, v),
    },
    document: { documentElement: { dataset: emptyDataset } },
  });
  assert.equal(emptyDataset.theme, "light");
  assert.equal(emptyDataset.uiStyle, undefined);
  assert.equal(emptyDataset.applePalette, undefined);
});

test("android api-bridge mirrors all user preference keys and preserves underscore keys on cache cleanup", async () => {
  const bridgeSrc = await readFile(new URL("../android-spa/api-bridge.ts", import.meta.url), "utf8");
  for (const key of [
    "luoyue-color-theme",
    "luoyue-ui-style",
    "luoyue-apple-palette",
    "luoyue-income-display-ratio",
    "luoyue-include-lobby-stats",
    "luoyue_festival_decor_v1",
    "luoyue_community_replies_v1",
    "luoyue-platform-name",
  ]) {
    assert.ok(bridgeSrc.includes(key), `api-bridge.ts should persist ${key}`);
  }
  assert.match(bridgeSrc, /installAndroidPrefsPersistenceBridge\(\)/);
  assert.match(bridgeSrc, /"luoyue_festival_decor"/);
  assert.doesNotMatch(bridgeSrc, /"luoyue-festival-decor"/);
});

test("updated v2.0.0 Web & Apple Touch PNG icons exist with valid PNG signatures", async () => {
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (const rel of [
    "../public/apple-touch-icon.png",
    "../public/icons/icon-152.png",
    "../public/icons/icon-167.png",
    "../public/icons/icon-180.png",
    "../public/icons/icon-192.png",
    "../public/icons/icon-512.png",
  ]) {
    const buf = await readFile(new URL(rel, import.meta.url));
    assert.ok(buf.length > 5_000, `${rel} should be a non-trivial rendered PNG`);
    assert.deepEqual(buf.subarray(0, 8), pngMagic, `${rel} must start with PNG magic header`);
  }
});
