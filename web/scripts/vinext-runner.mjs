import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { finalizeServerBuild } from "./finalize-server-build.mjs";

const args = process.argv.slice(2);

if (!args.length) {
  console.error("Usage: node scripts/vinext-runner.mjs <dev|build|start>");
  process.exit(1);
}

process.env.WRANGLER_LOG_PATH ||= ".wrangler/wrangler.log";

const child = spawn("vinext", args, {
  env: process.env,
  shell: process.platform === "win32",
  stdio: "inherit",
});

child.on("exit", async (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  if (code === 0 && args[0] === "build") {
    try {
      await finalizeServerBuild(resolve("dist/server"));
    } catch (error) {
      console.error("Could not finalize the server build:", error);
      process.exit(1);
    }
  }
  process.exit(code ?? 0);
});

child.on("error", (error) => {
  console.error(error);
  process.exit(1);
});
