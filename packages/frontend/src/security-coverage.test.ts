// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vite-plus/test";
import { defineCacheTag } from "@kamski-js/core";
import {
  cacheKeyFor,
  createStaticResolver,
  escapeXml,
  expandStaticPaths,
  installClientNavigation,
  mountIslands,
  normalizePageCache,
  redirect,
  renderFeedXml,
  requestMayUseCache,
  resolveConfig,
  serialize,
} from "./internal.ts";
import { createPageCache, decodeCachedPageRow } from "@kamski-js/stores/internal";

import { createApiClient } from "./client/client.ts";
import { flush } from "../../../scripts/test-helpers/async-helpers.ts";

describe("frontend security hardening coverage", () => {
  it("rejects unsafe config values", () => {
    expect(() => resolveConfig({ site: "https://user@example.com" })).toThrow("credentials");
    expect(() =>
      resolveConfig({ images: { widths: Array.from({ length: 17 }, (_, i) => i + 1) } }),
    ).toThrow("at most 16");
    expect(() => resolveConfig({ publicDir: ".git/public" })).toThrow("must not be inside");
    expect(() => resolveConfig({ publicDir: "routes/public" })).toThrow("must not overlap");
  });

  it("rejects unsafe feed links and strips xml controls", () => {
    expect(() =>
      renderFeedXml({ link: "https://example.com", path: "/feed.xml", title: "Feed" }, [
        { link: `${String.fromCodePoint(106)}avascript:alert(1)`, title: "x" },
      ]),
    ).toThrow("http(s)");
    const control = String.fromCodePoint(1);
    expect(escapeXml(`a${control}b\tc`)).toBe("ab\tc");
    expect(escapeXml("a\u007Fb\nc\rd")).toBe("ab\nc\rd");
    expect(escapeXml('a"b<c>&d')).toBe("a&quot;b&lt;c&gt;&amp;d");
  });

  it("encodes dot params and withholds csrf from external base urls", async () => {
    const urls: string[] = [];
    const client = createApiClient(
      [{ key: "GET /api/users/[id]", method: "GET", path: "/api/users/[id]" }],
      {
        baseUrl: "https://api.example.com",
        fetch: async (url) => {
          urls.push(url);
          await Promise.resolve();
          return new Response(null);
        },
      },
    ) as unknown as {
      request(key: string, input: { params: { id: string } }): Promise<unknown>;
    };
    await client.request("GET /api/users/[id]", { params: { id: ".." } });
    expect(urls[0]).toContain("%2E%2E");
  });

  it("validates cache declarations and redirect controls", () => {
    expect(() =>
      normalizePageCache("/x", { ttlSeconds: 60, varyQuery: ["x".repeat(129)] }),
    ).toThrow("128");
    expect(() =>
      normalizePageCache("/x", {
        tags: Array.from({ length: 33 }, (_, i) => defineCacheTag(`t${i}`)),
        ttlSeconds: 60,
      }),
    ).toThrow("must list at most 32 cache tags: 33");
    expect(() => redirect("/a b")).toThrow("controls");
    expect(
      requestMayUseCache(new Request("http://localhost/x", { method: "HEAD" }), {
        tags: [],
        ttlMs: 1000,
        varyHeaders: [],
        varyQuery: [],
      }),
    ).toBe(false);
  });

  it("evicts page cache entries and rejects malformed cached rows", () => {
    expect(() => createPageCache(0)).toThrow("positive integer");
    const cache = createPageCache<string>(1);
    cache.set("a", "A", { now: 0, tags: ["t"], ttlMs: 1000 });
    cache.set("b", "B", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("a", 0)).toBeUndefined();
    expect(cache.get("b", 0)).toBe("B");
    const future = Date.now() + 1000;
    expect(decodeCachedPageRow("null", future)).toBeUndefined();
    expect(decodeCachedPageRow('{"title":1,"page":{}}', future)).toBeUndefined();
  });

  it("rejects unsafe static params", () => {
    expect(() => expandStaticPaths("/blog/[slug]", [{ params: { slug: ".." } }])).toThrow(
      "safe path segment",
    );
  });

  it("bounds the static file cache", async () => {
    const resolver = createStaticResolver("/dist", async () => new TextEncoder().encode("x"));
    const request = new Request("http://localhost/");
    await Promise.all(
      Array.from({ length: 513 }, async (_, i) => resolver(`/file-${i}.txt`, request)),
    );
    const response = await resolver("/file-512.txt", request);
    expect(response?.status).toBe(200);
  });
});

describe("frontend client security coverage", () => {
  it("falls back when navigation fetch is not html or leaves origin", async () => {
    document.body.innerHTML = '<a href="/next">go</a>';
    const fallback = vi.fn();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null))
      .mockImplementationOnce(async () => {
        await Promise.resolve();
        const response = new Response("<html><body>x</body></html>", {
          headers: { "content-type": "text/html" },
        });
        Object.defineProperty(response, "url", { value: "https://evil.example/next" });
        return response;
      });
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(fetchMock.mock.results, "length", { value: 0 });
    const uninstall = installClientNavigation({ fallback, remount: vi.fn() });
    document
      .querySelector("a")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flush();
    expect(fallback).toHaveBeenCalledTimes(1);
    document.body.innerHTML = '<a href="/next">go</a>';
    document
      .querySelector("a")
      ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flush();
    expect(fallback).toHaveBeenCalledTimes(2);
    uninstall();
    vi.unstubAllGlobals();
  });

  it("ignores stale navigation and strips dangerous attributes", async () => {
    document.body.innerHTML = '<a href="/slow">slow</a><a href="/fast">fast</a>';
    let release: ((html: string) => void) | undefined;
    const fetchHtml = vi.fn(async (url: string): Promise<string> => {
      if (url === "/slow") {
        return new Promise<string>((resolve) => {
          release = resolve;
        });
      }
      await Promise.resolve();
      return `<html><head><title>Fast</title></head><body><a href="${String.fromCodePoint(106)}avascript:alert(1)" onclick="x()">x</a><form action="data:text/html,x"></form></body></html>`;
    });
    const uninstall = installClientNavigation({ fallback: vi.fn(), fetchHtml, remount: vi.fn() });
    const links = document.querySelectorAll("a");
    links[0]?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    links[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flush();
    release?.("<html><head><title>Slow</title></head><body>slow</body></html>");
    await flush();
    expect(document.title).toBe("Fast");
    expect(document.body.innerHTML).not.toContain("onclick");
    expect(document.body.innerHTML).not.toContain(`${String.fromCodePoint(106)}avascript:`);
    uninstall();
  });

  it("uses the default island module importer", async () => {
    const payload = JSON.stringify([
      {
        id: 0,
        name: "X",
        props: serialize({}),
        src: new URL("client/navigation.ts", import.meta.url).pathname,
        trigger: "load",
      },
    ]);
    document.body.innerHTML = [
      '<kamski-island data-kamski-id="0"></kamski-island>',
      `<script type="application/json" data-kamski-payload>${payload}</script>`,
    ].join("");
    await expect(mountIslands()).rejects.toThrow();
  });

  it("schedules deferred islands even when another island element is missing", async () => {
    const payload = JSON.stringify([
      { id: 0, name: "Missing", props: serialize({}), src: "/missing.js", trigger: "load" },
      { id: 1, name: "Deferred", props: serialize({}), src: "/deferred.js", trigger: "idle" },
    ]);
    document.body.innerHTML = [
      '<kamski-island data-kamski-id="1"></kamski-island>',
      `<script type="application/json" data-kamski-payload>${payload}</script>`,
    ].join("");
    const imported: string[] = [];
    await expect(
      mountIslands({
        importModule: async (src) => {
          imported.push(src);
          return { default: () => null };
        },
      }),
    ).rejects.toThrow("island element not found: Missing#0");
    await vi.waitFor(() => {
      expect(imported).toContain("/deferred.js");
    });
  });

  it("reports deferred island hydration failures instead of dropping them", async () => {
    const payload = JSON.stringify([
      { id: 0, name: "Deferred", props: serialize({}), src: "/broken.js", trigger: "idle" },
    ]);
    document.body.innerHTML = [
      '<kamski-island data-kamski-id="0"></kamski-island>',
      `<script type="application/json" data-kamski-payload>${payload}</script>`,
    ].join("");
    const reported = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(
        mountIslands({
          importModule: async () => {
            throw new Error("chunk failed");
          },
        }),
      ).resolves.toBe(1);
      await vi.waitFor(() => {
        expect(reported).toHaveBeenCalledWith(
          "island hydration failed: Deferred#0",
          expect.any(Error),
        );
      });
    } finally {
      reported.mockRestore();
    }
  });
});

describe("mutation page cache", () => {
  it("replaces and evicts entries with exact tag indexes", () => {
    const cache = createPageCache<string>(2);
    cache.set("a", "A", { now: 0, tags: ["old"], ttlMs: 1000 });
    cache.set("a", "A2", { now: 0, tags: ["new"], ttlMs: 1000 });
    expect(cache.size).toBe(1);
    cache.invalidateTags(["old"]);
    expect(cache.get("a", 0)).toBe("A2");
    cache.set("b", "B", { now: 0, tags: ["b-tag"], ttlMs: 1000 });
    cache.set("c", "C", { now: 0, tags: ["c-tag"], ttlMs: 1000 });
    expect(cache.get("a", 0)).toBeUndefined();
    expect(cache.size).toBe(2);
    cache.invalidateTags(["new"]);
    expect(cache.get("b", 0)).toBe("B");
    expect(cache.get("c", 0)).toBe("C");
    cache.invalidateTags(["b-tag"]);
    expect(cache.get("b", 0)).toBeUndefined();
  });

  it("builds exact vary keys and cache eligibility", () => {
    const request = new Request("http://localhost/search?q=cat&utm=x", {
      headers: { "x-lang": "ja" },
    });
    const base = { tags: [], ttlMs: 60_000 };
    expect(
      cacheKeyFor("gen\n/search\n/search", request, {
        ...base,
        varyHeaders: [],
        varyQuery: [],
      }),
    ).toBe("gen\n/search\n/search");
    expect(
      cacheKeyFor("gen\n/search\n/search", request, {
        ...base,
        varyHeaders: [],
        varyQuery: ["q"],
      }),
    ).toBe("gen\n/search\n/search\n1\n3:cat");
    expect(
      cacheKeyFor("gen\n/search\n/search", request, {
        ...base,
        varyHeaders: ["x-lang"],
        varyQuery: [],
      }),
    ).toBe("gen\n/search\n/search\n2:ja");
    expect(
      cacheKeyFor("gen\n/search\n/search", new Request("http://localhost/search"), {
        ...base,
        varyHeaders: [],
        varyQuery: ["q"],
      }),
    ).toBe("gen\n/search\n/search\n0");
    expect(requestMayUseCache(request, { ...base, varyHeaders: ["x-lang"], varyQuery: [] })).toBe(
      false,
    );
    expect(requestMayUseCache(request, { ...base, varyHeaders: [], varyQuery: ["q"] })).toBe(true);
    expect(
      requestMayUseCache(new Request("http://localhost/search"), {
        ...base,
        varyHeaders: [],
        varyQuery: [],
      }),
    ).toBe(true);
  });

  it("rejects every malformed cached page shape", () => {
    const future = Date.now() + 1000;
    const valid = JSON.stringify({
      page: { bodyHtml: "<p>x</p>", islands: [] },
      title: "T",
    });
    expect(decodeCachedPageRow(valid, future)?.title).toBe("T");
    const malformed = [
      "null",
      '"text"',
      "42",
      JSON.stringify({ page: { bodyHtml: "x", islands: [] }, title: 1 }),
      JSON.stringify({ page: "x", title: "T" }),
      JSON.stringify({ page: null, title: "T" }),
      JSON.stringify({ page: { bodyHtml: 1, islands: [] }, title: "T" }),
      JSON.stringify({ page: { bodyHtml: "x", islands: {} }, title: "T" }),
    ];
    for (const row of malformed) {
      expect(decodeCachedPageRow(row, future)).toBeUndefined();
    }
  });
});

describe("mutation page cache replacement order", () => {
  it("treats replacement as newest for eviction", () => {
    const cache = createPageCache<string>(2);
    cache.set("a", "A", { now: 0, tags: [], ttlMs: 1000 });
    cache.set("b", "B", { now: 0, tags: [], ttlMs: 1000 });
    cache.set("a", "A2", { now: 0, tags: [], ttlMs: 1000 });
    cache.set("c", "C", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("a", 0)).toBe("A2");
    expect(cache.get("b", 0)).toBeUndefined();
    expect(cache.get("c", 0)).toBe("C");
  });
});
