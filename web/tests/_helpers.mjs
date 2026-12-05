import { readFile } from "node:fs/promises";

export async function readResolvedCss(entryUrl = new URL("../app/globals.css", import.meta.url)) {
  const raw = await readFile(entryUrl, "utf8");
  const lines = raw.split("\n");
  const chunks = [];
  for (const line of lines) {
    const match = line.match(/^\s*@import\s+["'](\.[^"']+)["']\s*;\s*$/);
    if (match) {
      chunks.push(await readResolvedCss(new URL(match[1], entryUrl)));
    } else {
      chunks.push(line);
    }
  }
  return chunks.join("\n");
}

const FRONTEND_SOURCES = [
  "../app/page.tsx",
  "../app/components/auth-gate.tsx",
  "../app/components/dashboard.tsx",
  "../app/components/dashboard-widgets.tsx",
  "../app/components/module-analysis-panel.tsx",
  "../app/components/community-panel.tsx",
  "../app/mcdev/types.ts",
  "../app/mcdev/formatters.ts",
  "../app/mcdev/excel-export.ts",
  "../app/mcdev/html-reports.ts",
  "../app/mcdev/pdf-export.ts",
];

export async function readAllFrontendSources() {
  const contents = await Promise.all(
    FRONTEND_SOURCES.map((relativePath) => readFile(new URL(relativePath, import.meta.url), "utf8")),
  );
  return contents.join("\n\n");
}
