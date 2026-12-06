import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");

export default defineConfig({
  root: __dirname,
  base: "/",
  publicDir: false,
  plugins: [react()],
  css: {
    postcss: PROJECT_ROOT,
  },
  resolve: {
    alias: [
      {
        find: /^(?:.*\/)?lib\/saved-accounts-store(?:\.ts)?$/,
        replacement: path.join(__dirname, "saved-accounts-android.ts"),
      },
      {
        find: "@",
        replacement: PROJECT_ROOT,
      },
    ],
  },
  define: {
    "process.env.DEBUG_MCDEV_LOGS": JSON.stringify("0"),
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  build: {
    outDir: process.env.ANDROID_WWW_OUT || path.resolve(__dirname, "../../android/assets/www"),
    emptyOutDir: true,
    target: "es2020",
    sourcemap: false,
    chunkSizeWarningLimit: 2500,
    rollupOptions: {
      input: path.join(__dirname, "index.html"),
    },
  },
});
