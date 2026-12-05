import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { finalizeServerBuild } from "../scripts/finalize-server-build.mjs";

test("a rebuilt server loads the new SSR module and asset manifest in the same process", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "luoyue-server-build-test-"));
  try {
    await writeFile(path.join(directory, "package.json"), '{"type":"module"}');
    await mkdir(path.join(directory, "ssr"));
    async function build(version) {
      await writeFile(path.join(directory, "manifest.js"), `export default "${version}";`);
      await writeFile(path.join(directory, "ssr/index.js"), 'import manifest from "../manifest.js"; export default () => manifest;');
      await writeFile(path.join(directory, "index.js"), 'import manifest from "./manifest.js"; export default { async fetch() { const {default: render} = await import("./ssr/index.js"); return new Response(JSON.stringify([manifest, render()])); } };');
    }
    const entry = pathToFileURL(path.join(directory, "index.js")).href;
    await build("old");
    // Reproduce the legacy server having already cached unversioned imports.
    const old = (await import(`${entry}?legacy`)).default;
    assert.deepEqual(await (await old.fetch()).json(), ["old", "old"]);
    await build("first");
    const firstVersion = await finalizeServerBuild(directory);
    const first = (await import(`${entry}?first`)).default;
    assert.deepEqual(await (await first.fetch()).json(), ["first", "first"]);
    await build("second");
    const secondVersion = await finalizeServerBuild(directory);
    const second = (await import(`${entry}?second`)).default;
    assert.notEqual(firstVersion, secondVersion);
    assert.deepEqual(await (await second.fetch()).json(), ["second", "second"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
