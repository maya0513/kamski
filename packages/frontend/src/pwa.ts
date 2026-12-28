import type { PwaConfig } from "./config-pwa.ts";

export type { PwaConfig, PwaIcon } from "./config-pwa.ts";

export function pwaManifestSource(pwa: PwaConfig, lang: string): string {
  const manifest: Record<string, unknown> = {
    background_color: pwa.backgroundColor,
    display: pwa.display ?? "standalone",
    icons: pwa.icons.map((icon) => {
      const entry: Record<string, unknown> = {};
      if (icon.purpose !== undefined) {
        entry.purpose = icon.purpose;
      }
      entry.sizes = icon.sizes;
      entry.src = icon.src;
      entry.type = icon.type;
      return entry;
    }),
    lang,
    name: pwa.name,
    scope: "/",
    short_name: pwa.shortName ?? pwa.name,
    start_url: pwa.startUrl ?? "/",
    theme_color: pwa.themeColor,
  };
  if (pwa.description !== undefined) {
    manifest.description = pwa.description;
  }
  const sorted = Object.fromEntries(
    Object.entries(manifest).toSorted(([a], [b]) => a.localeCompare(b)),
  );
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

export interface ServiceWorkerOptions {
  cacheName: string;
  offline?: string | undefined;
  precache: readonly string[];
}

export function serviceWorkerSource(options: ServiceWorkerOptions): string {
  const precache = [...new Set(options.precache)].toSorted();
  return [
    `const CACHE = ${JSON.stringify(options.cacheName)};`,
    `const PRECACHE = ${JSON.stringify(precache)};`,
    `const OFFLINE = ${options.offline === undefined ? "null" : JSON.stringify(options.offline)};`,
    'self.addEventListener("install", (event) => {',
    "  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)));",
    "  self.skipWaiting();",
    "});",
    'self.addEventListener("activate", (event) => {',
    "  event.waitUntil(",
    "    caches.keys().then((keys) =>",
    "      Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))),",
    "    ),",
    "  );",
    "  self.clients.claim();",
    "});",
    'self.addEventListener("fetch", (event) => {',
    "  const url = new URL(event.request.url);",
    '  if (event.request.method !== "GET" || url.origin !== self.location.origin) {',
    "    return;",
    "  }",
    '  if (url.pathname.startsWith("/api/")) {',
    "    return;",
    "  }",
    '  if (event.request.mode === "navigate") {',
    "    event.respondWith(",
    "      fetch(event.request).catch(async () => {",
    "        const cache = await caches.open(CACHE);",
    "        return (await cache.match(event.request)) ?? (OFFLINE === null ? Response.error() : (await cache.match(OFFLINE)) ?? Response.error());",
    "      }),",
    "    );",
    "    return;",
    "  }",
    "  event.respondWith(",
    "    caches.match(event.request).then((cached) => cached ?? fetch(event.request)),",
    "  );",
    "});",
    "",
  ].join("\n");
}

export function devServiceWorkerSource(): string {
  return [
    'self.addEventListener("install", () => {',
    "  self.skipWaiting();",
    "});",
    'self.addEventListener("activate", (event) => {',
    "  event.waitUntil(",
    "    caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key)))),",
    "  );",
    "  self.clients.claim();",
    "});",
    "",
  ].join("\n");
}

export function serviceWorkerRegisterSource(): string {
  return 'if ("serviceWorker" in navigator) {\n  navigator.serviceWorker.register("/sw.js");\n}\n';
}
