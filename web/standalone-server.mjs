import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGzip, gzipSync } from "node:zlib";
import { DEFAULT_KEEP_LOG_BYTES, DEFAULT_MAX_LOG_BYTES, trimProjectLogs } from "./scripts/log-rotation.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.join(__dirname, "dist", "client");
const serverEntry = path.join(__dirname, "dist", "server", "index.js");
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "loopback";
const buildId = "luoyue-20260912-realtime-pdf-direct-download";
const maxLogBytes = Number(process.env.LUOYUE_MAX_LOG_BYTES || DEFAULT_MAX_LOG_BYTES);
const keepLogBytes = Number(process.env.LUOYUE_KEEP_LOG_BYTES || DEFAULT_KEEP_LOG_BYTES);
const logCheckIntervalMs = 10 * 60 * 1000;

const mimeTypes = new Map([
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".ico", "image/x-icon"],
  [".txt", "text/plain; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
]);

function getContentType(filePath) {
  return mimeTypes.get(path.extname(filePath).toLowerCase()) || "application/octet-stream";
}

function normalizeAssetPath(urlPath) {
  const decoded = decodeURIComponent(urlPath);
  const trimmed = decoded === "/" ? "/index.html" : decoded;
  const relative = trimmed.replace(/^\/+/, "");
  const absolute = path.resolve(clientDir, relative);
  if (!absolute.startsWith(path.resolve(clientDir) + path.sep) && absolute !== path.resolve(clientDir)) {
    return null;
  }
  return absolute;
}

function getAssetCacheControl(urlPath) {
  if (urlPath.startsWith("/assets/")) {
    return "public, max-age=31536000, immutable";
  }
  if (/\.(svg|png|jpe?g|webp|ico|woff2?|ttf|otf)$/i.test(urlPath)) {
    return "public, max-age=86400";
  }
  return "no-store, max-age=0";
}

function isCompressibleType(contentType) {
  return /^(text\/|application\/javascript|application\/json|image\/svg\+xml)/i.test(contentType);
}

function acceptsGzip(requestHeaders) {
  const encoding = requestHeaders["accept-encoding"];
  return typeof encoding === "string" && /\bgzip\b/i.test(encoding);
}

async function sendFile(filePath, urlPath, requestHeaders, response) {
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return false;
    const contentType = getContentType(filePath);
    const cacheControl = getAssetCacheControl(urlPath);
    const shouldGzip = info.size > 1024 && isCompressibleType(contentType) && acceptsGzip(requestHeaders);

    if (shouldGzip) {
      response.writeHead(200, {
        "cache-control": cacheControl,
        "content-encoding": "gzip",
        "content-type": contentType,
        vary: "Accept-Encoding",
      });
      createReadStream(filePath).pipe(createGzip()).pipe(response);
      return true;
    }

    response.writeHead(200, {
      "cache-control": cacheControl,
      "content-length": String(info.size),
      "content-type": contentType,
    });
    createReadStream(filePath).pipe(response);
    return true;
  } catch {
    return false;
  }
}

async function staticAssetFetch(request) {
  const urlPath = new URL(request.url).pathname;
  const filePath = normalizeAssetPath(urlPath);
  if (!filePath) return new Response("Not found", { status: 404 });
  try {
    const file = await readFile(filePath);
    return new Response(file, {
      headers: {
        "cache-control": getAssetCacheControl(urlPath),
        "content-type": getContentType(filePath),
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}

async function readRequestBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

function copyHeaders(headers) {
  const result = {};
  for (const [key, value] of Object.entries(headers)) {
    if (Array.isArray(value)) result[key] = value.join(", ");
    else if (typeof value === "string") result[key] = value;
  }
  return result;
}

const startedAt = new Date().toISOString();
let cachedInlineCss = null;
let worker = null;
let workerMtimeMs = -1;

async function getWorker() {
  const info = await stat(serverEntry);
  if (worker && info.mtimeMs === workerMtimeMs) return worker;

  worker = await import(`${pathToFileURL(serverEntry).href}?build=${info.mtimeMs}`).then(
    (module) => module.default,
  );
  workerMtimeMs = info.mtimeMs;
  cachedInlineCss = null;
  return worker;
}

async function getInlineCss() {
  if (cachedInlineCss !== null) return cachedInlineCss;
  try {
    const assetsDir = path.join(clientDir, "assets");
    const cssFile = (await readdir(assetsDir)).find((file) => /^index-.*\.css$/.test(file));
    cachedInlineCss = cssFile ? await readFile(path.join(assetsDir, cssFile), "utf8") : "";
  } catch {
    cachedInlineCss = "";
  }
  return cachedInlineCss;
}

async function withInlineCssFallback(response) {
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("text/html") || !response.body) return response;

  const html = await response.text();
  // Avoid duplicating 120KB+ of CSS inline when the SSR output already links the hashed stylesheet.
  if (html.includes("data-luoyue-inline-css") || /<link[^>]+rel=["']stylesheet["']/i.test(html)) {
    return new Response(html, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  }

  const css = await getInlineCss();
  if (!css) {
    return new Response(html, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  }

  const inlined = html.replace("</head>", `<style data-luoyue-inline-css>${css}</style></head>`);
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.set("content-type", "text/html; charset=utf-8");
  return new Response(inlined, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function handleRequest(nodeRequest, nodeResponse) {
  try {
    const url = new URL(nodeRequest.url || "/", `http://${nodeRequest.headers.host || `${host}:${port}`}`);
    if (url.pathname === "/__luoyue_health") {
      nodeResponse.writeHead(200, {
        "cache-control": "no-store, max-age=0",
        "content-type": "application/json; charset=utf-8",
      });
      nodeResponse.end(
        JSON.stringify({
          ok: true,
          buildId,
          pid: process.pid,
          root: __dirname,
          startedAt,
        }),
      );
      return;
    }

    const assetPath = normalizeAssetPath(url.pathname);
    if (assetPath && (await sendFile(assetPath, url.pathname, nodeRequest.headers, nodeResponse))) return;

    const body = ["GET", "HEAD"].includes(nodeRequest.method || "GET") ? undefined : await readRequestBody(nodeRequest);
    const request = new Request(url, {
      method: nodeRequest.method,
      headers: copyHeaders(nodeRequest.headers),
      body,
      duplex: body ? "half" : undefined,
    });

    const currentWorker = await getWorker();
    const workerResponse = await currentWorker.fetch(
      request,
      {
        ASSETS: { fetch: staticAssetFetch },
      },
      {
        waitUntil() {},
        passThroughOnException() {},
      },
    );
    const response = await withInlineCssFallback(workerResponse);
    response.headers.set("cache-control", "no-store, max-age=0");

    if (nodeRequest.method === "HEAD" || !response.body) {
      nodeResponse.writeHead(response.status, Object.fromEntries(response.headers.entries()));
      nodeResponse.end();
      return;
    }

    const rawBuffer = Buffer.from(await response.arrayBuffer());
    const contentType = response.headers.get("content-type") || "";
    const headers = Object.fromEntries(response.headers.entries());
    if (
      rawBuffer.length > 1024 &&
      !response.headers.get("content-encoding") &&
      isCompressibleType(contentType) &&
      acceptsGzip(nodeRequest.headers)
    ) {
      const zipped = gzipSync(rawBuffer);
      headers["content-encoding"] = "gzip";
      headers["content-length"] = String(zipped.length);
      headers.vary = "Accept-Encoding";
      nodeResponse.writeHead(response.status, headers);
      nodeResponse.end(zipped);
      return;
    }

    headers["content-length"] = String(rawBuffer.length);
    nodeResponse.writeHead(response.status, headers);
    nodeResponse.end(rawBuffer);
  } catch (error) {
    console.error(error);
    nodeResponse.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    nodeResponse.end(error instanceof Error ? error.stack || error.message : String(error));
  }
}

function getListenHosts(value) {
  if (!value || value === "loopback") return ["localhost", "127.0.0.1"];
  return [value];
}

async function listenOnHost(hostname) {
  const server = createServer(handleRequest);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, hostname, () => {
      server.off("error", reject);
      resolve(server);
    });
  });
}

const listenHosts = getListenHosts(host);
const activeServers = [];
const listenErrors = [];

for (const hostname of listenHosts) {
  try {
    await listenOnHost(hostname);
    activeServers.push(hostname);
  } catch (error) {
    listenErrors.push(`${hostname}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

if (!activeServers.length) {
  console.error(`Luoyue MCDevManager Web failed to listen on port ${port}.`);
  for (const error of listenErrors) console.error(error);
  process.exit(1);
}

await trimProjectLogs(__dirname, { maxBytes: maxLogBytes, keepBytes: keepLogBytes });
const logTrimTimer = setInterval(() => {
  void trimProjectLogs(__dirname, { maxBytes: maxLogBytes, keepBytes: keepLogBytes });
}, logCheckIntervalMs);
logTrimTimer.unref();

console.log(`Luoyue MCDevManager Web is running at http://localhost:${port}`);
console.log(`Listening on: ${activeServers.join(", ")}`);
