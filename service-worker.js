/*
 * Family Finance PWA shell cache.
 * Only the public app shell (/) and public static assets (/static/) are cached.
 * API, authentication, account data, statements, uploads and attachments are
 * intentionally outside these allowlisted paths and are never cached here.
 */
const CACHE_NAME = "family-finance-pwa-shell-v1";
const CACHE_PREFIX = "family-finance-pwa-shell-";

function isSafeStaticResponse(response) {
  if (!response || !response.ok || response.type !== "basic") return false;
  const cacheControl = response.headers.get("cache-control") || "";
  if (/\b(no-store|private)\b/i.test(cacheControl)) return false;
  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  return /^(text\/css|text\/javascript|application\/javascript|image\/(png|jpeg|webp|gif|svg\+xml)|font\/|application\/(font-woff|font-woff2|vnd\.ms-fontobject))/.test(contentType);
}

async function storePublicShell() {
  const cache = await caches.open(CACHE_NAME);
  const response = await fetch("/", {
    method: "GET",
    credentials: "omit",
    cache: "no-store",
    headers: { "Accept": "text/html" }
  });
  if (!response.ok || response.type !== "basic") return;
  const cacheControl = response.headers.get("cache-control") || "";
  if (/\b(no-store|private)\b/i.test(cacheControl)) return;

  await cache.put("/", response.clone());
  const html = await response.text();
  const assetUrls = new Set();
  const assetPattern = /(?:src|href)\s*=\s*["'](\/static\/[^"']+)["']/gi;
  let match;
  while ((match = assetPattern.exec(html)) !== null) {
    assetUrls.add(match[1]);
  }

  await Promise.all(Array.from(assetUrls, async (assetUrl) => {
    try {
      const assetResponse = await fetch(assetUrl, {
        method: "GET",
        credentials: "omit",
        cache: "no-store"
      });
      if (isSafeStaticResponse(assetResponse)) {
        await cache.put(assetUrl, assetResponse.clone());
      }
    } catch (_) {
      // A failed optional static asset must not prevent the worker from installing.
    }
  }));
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    try {
      await storePublicShell();
    } catch (_) {
      // Registration can still succeed; online requests continue to work normally.
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function fetchPublicDocument() {
  try {
    const response = await fetch("/", {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      headers: { "Accept": "text/html" }
    });
    if (response.ok && response.type === "basic") {
      const cacheControl = response.headers.get("cache-control") || "";
      if (!/\b(no-store|private)\b/i.test(cacheControl)) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put("/", response.clone());
      }
    }
    return response;
  } catch (_) {
    const cached = await caches.match("/");
    if (cached) return cached;
    return new Response(
      "<!doctype html><html lang=\"zh-Hant\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>目前離線</title><body><main><h1>目前沒有網路連線</h1><p>請恢復網路後重新開啟家庭記帳系統。帳務資料不會在離線時載入或儲存。</p></main></body></html>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }
}

async function fetchPublicStaticAsset(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request, {
      method: "GET",
      credentials: "omit",
      cache: "no-store"
    });
    if (isSafeStaticResponse(response)) {
      await cache.put(request, response.clone());
    }
    return response;
  } catch (_) {
    const cached = await cache.match(request);
    if (cached) return cached;
    return Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Explicit allowlist: no /api, /auth, account records, uploads, or document routes.
  if (url.pathname === "/" && request.mode === "navigate") {
    event.respondWith(fetchPublicDocument());
    return;
  }

  if (url.pathname.startsWith("/static/")) {
    event.respondWith(fetchPublicStaticAsset(request));
  }
});
