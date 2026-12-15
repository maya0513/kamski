import type { PwaConfig } from "./config-pwa.ts";

export type { PwaConfig, PwaIcon } from "./config-pwa.ts";

export function pwaManifestSource(pwa: PwaConfig, lang: string): string {
  return `${JSON.stringify(
    {
      background_color: pwa.backgroundColor,
      description: pwa.description,
      display: pwa.display ?? "standalone",
      icons: pwa.icons,
      lang,
      name: pwa.name,
      scope: "/",
      short_name: pwa.shortName ?? pwa.name,
      start_url: pwa.startUrl ?? "/",
      theme_color: pwa.themeColor,
    },
    null,
    2,
  )}\n`;
}

export function serviceWorkerSource(args: {
  cacheName: string;
  precache: readonly string[];
  offline?: string | undefined;
}): string {
  return [
    `const CACHE = ${JSON.stringify(args.cacheName)};`,
    `const PRECACHE = ${JSON.stringify([...args.precache].toSorted())};`,
    `const OFFLINE = ${JSON.stringify(args.offline ?? null)};`,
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
