import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";

// Version the entire module graph: cache-busting index.js alone leaves imported
// SSR modules and asset manifests cached in a long-running standalone server.
export async function finalizeServerBuild(serverDirectory) {
  const entries = (await readdir(serverDirectory)).filter((name) => !name.startsWith("build-"));
  const hash = createHash("sha256");
  async function hashFile(relative) {
    const absolute = path.join(serverDirectory, relative);
    const children = await readdir(absolute, { withFileTypes: true }).catch((error) => {
      if (error.code === "ENOTDIR") return null;
      throw error;
    });
    if (children) {
      for (const child of children.sort((a, b) => a.name.localeCompare(b.name))) {
        await hashFile(path.join(relative, child.name));
      }
    } else {
      hash.update(relative);
      hash.update(await readFile(absolute));
    }
  }
  for (const entry of entries.sort()) await hashFile(entry);
  const directoryName = `build-${hash.digest("hex").slice(0, 20)}`;
  const versionDirectory = path.join(serverDirectory, directoryName);
  await mkdir(versionDirectory, { recursive: true });
  for (const entry of entries) {
    await cp(path.join(serverDirectory, entry), path.join(versionDirectory, entry), { recursive: true });
  }
  const temporaryEntry = path.join(serverDirectory, ".index.js.tmp");
  await writeFile(temporaryEntry, `export * from "./${directoryName}/index.js";\nexport { default } from "./${directoryName}/index.js";\n`);
  await rename(temporaryEntry, path.join(serverDirectory, "index.js"));
  return directoryName;
}
