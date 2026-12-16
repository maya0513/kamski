import { describe, expect, it } from "vite-plus/test";
import { defineFeed, renderFeedXml, type FeedDeclaration } from "../src/feed.ts";
import {
  devServiceWorkerSource,
  pwaManifestSource,
  serviceWorkerRegisterSource,
  serviceWorkerSource,
} from "../src/pwa.ts";

describe("pwa exact sources", () => {
  it("renders the manifest with defaults exactly", () => {
    expect(
      pwaManifestSource(
        {
          backgroundColor: "#fff",
          icons: [{ sizes: "any", src: "/icon.svg", type: "image/svg+xml" }],
          name: "Notes",
          themeColor: "#111",
        },
        "en",
      ),
    ).toBe(
      [
        "{",
        '  "background_color": "#fff",',
        '  "display": "standalone",',
        '  "icons": [',
        "    {",
        '      "sizes": "any",',
        '      "src": "/icon.svg",',
        '      "type": "image/svg+xml"',
        "    }",
        "  ],",
        '  "lang": "en",',
        '  "name": "Notes",',
        '  "scope": "/",',
        '  "short_name": "Notes",',
        '  "start_url": "/",',
        '  "theme_color": "#111"',
        "}",
        "",
      ].join("\n"),
    );
  });

  it("renders the service worker exactly", () => {
    expect(
      serviceWorkerSource({ cacheName: "v1", offline: "/offline", precache: ["/b", "/a"] }),
    ).toBe(
      [
        'const CACHE = "v1";',
        'const PRECACHE = ["/a","/b"];',
        'const OFFLINE = "/offline";',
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
      ].join("\n"),
    );
  });

  it("renders the dev worker and register snippet exactly", () => {
    expect(devServiceWorkerSource()).toBe(
      [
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
      ].join("\n"),
    );
    expect(serviceWorkerRegisterSource()).toBe(
      'if ("serviceWorker" in navigator) {\n  navigator.serviceWorker.register("/sw.js");\n}\n',
    );
  });
});

describe("feed exact errors", () => {
  const base: FeedDeclaration = { link: "https://example.com", path: "/feed.xml", title: "Feed" };

  it("names the exact declaration problems", () => {
    expect(() => defineFeed({ ...base, path: 42 } as unknown as FeedDeclaration, () => [])).toThrow(
      new TypeError("feed path must be an absolute path ending in .xml: 42"),
    );
    expect(() =>
      defineFeed({ ...base, title: 42 } as unknown as FeedDeclaration, () => []),
    ).toThrow(new TypeError("feed title must not be empty"));
    expect(() => defineFeed({ ...base, link: "not a url" }, () => [])).toThrow(
      new Error('feed link must be an absolute URL such as "https://example.com/feed"'),
    );
  });

  it("renders http and https item links exactly", () => {
    expect(
      renderFeedXml(base, [
        { link: "http://example.com/a", title: "A" },
        { link: "https://example.com/b", title: "B" },
      ]),
    ).toContain("<link>http://example.com/a</link>");
    expect(renderFeedXml(base, [{ link: "https://example.com/b", title: "B" }])).toContain(
      "<link>https://example.com/b</link>",
    );
  });
});
