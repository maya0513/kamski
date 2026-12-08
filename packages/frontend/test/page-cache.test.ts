import { cp, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { cacheKeyFor, PageCache, requestMayUseCache } from "../src/routing/page-cache.ts";
import { startServer, type RuntimeServer } from "../src/server/node.ts";

describe("PageCache", () => {
  it("returns stored values until the ttl expires", () => {
    const cache = new PageCache<string>();
    cache.set("k", "v", { now: 100, tags: [], ttlMs: 1000 });
    expect(cache.get("k", 500)).toBe("v");
    expect(cache.get("k", 1099)).toBe("v");
    expect(cache.get("k", 1100)).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it("misses unknown keys", () => {
    const cache = new PageCache<string>();
    expect(cache.get("nope", 0)).toBeUndefined();
  });

  it("overwrites an existing key", () => {
    const cache = new PageCache<string>();
    cache.set("k", "a", { now: 0, tags: [], ttlMs: 1000 });
    cache.set("k", "b", { now: 0, tags: [], ttlMs: 1000 });
    expect(cache.get("k", 10)).toBe("b");
    expect(cache.size).toBe(1);
  });

  it("invalidates entries by tag and keeps the others", () => {
    const cache = new PageCache<string>();
    cache.set("a", "1", { now: 0, tags: ["numbers"], ttlMs: 1000 });
    cache.set("b", "2", { now: 0, tags: ["other"], ttlMs: 1000 });
    cache.set("c", "3", { now: 0, tags: ["numbers", "other"], ttlMs: 1000 });
    cache.invalidateTags(["numbers"]);
    expect(cache.get("a", 10)).toBeUndefined();
    expect(cache.get("b", 10)).toBe("2");
    expect(cache.get("c", 10)).toBeUndefined();
    cache.invalidateTags([]);
    expect(cache.size).toBe(1);
    cache.clear();
    expect(cache.size).toBe(0);
  });
});

describe("cacheKeyFor and requestMayUseCache", () => {
  it("distinguishes patterns and paths", () => {
    expect(cacheKeyFor("/users/[id]", "/users/7")).not.toBe(cacheKeyFor("/users/[id]", "/users/8"));
    expect(cacheKeyFor("/a", "/a")).not.toBe(cacheKeyFor("/b", "/a"));
  });

  it("allows anonymous requests and refuses authenticated ones", () => {
    expect(requestMayUseCache(new Request("http://localhost/x"))).toBe(true);
    expect(
      requestMayUseCache(
        new Request("http://localhost/x", { headers: { authorization: "Bearer t" } }),
      ),
    ).toBe(false);
    expect(
      requestMayUseCache(new Request("http://localhost/x", { headers: { cookie: "a=1" } })),
    ).toBe(false);
  });
});

const here = import.meta.dirname;
const miniCache = join(here, "fixtures", "mini-cache");

async function copyFixture(src: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

describe("cached load pages over HTTP", () => {
  let server: RuntimeServer;
  let base = "";
  beforeAll(async () => {
    server = await startServer(await copyFixture(miniCache), { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("serves the declared page from the cache on the second request", async () => {
    const first = await fetch(`${base}/cached`);
    expect(first.status).toBe(200);
    const firstBody = await first.text();
    expect(firstBody).toContain("cached count 1");
    const second = await fetch(`${base}/cached`);
    expect(await second.text()).toBe(firstBody);
  });

  it("bypasses the cache for requests with a cookie and does not store them", async () => {
    const withCookie = await fetch(`${base}/cached`, { headers: { cookie: "session=x" } });
    expect(await withCookie.text()).toContain("cached count 2");
    const plain = await fetch(`${base}/cached`);
    expect(await plain.text()).toContain("cached count 1");
  });

  it("re-runs load on every request for pages without a declaration", async () => {
    const first = await fetch(`${base}/plain`);
    expect(await first.text()).toContain("plain count 3");
    const second = await fetch(`${base}/plain`);
    expect(await second.text()).toContain("plain count 4");
  });
});

const miniCacheInvalidate = join(here, "fixtures", "mini-cache-invalidate");

describe("page cache invalidation from app code over HTTP", () => {
  let server: RuntimeServer;
  let base = "";
  beforeAll(async () => {
    server = await startServer(await copyFixture(miniCacheInvalidate), { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("re-renders the cached page after an endpoint invalidates its tag", async () => {
    const first = await fetch(`${base}/cached`);
    expect(await first.text()).toContain("cached count 1");
    const second = await fetch(`${base}/cached`);
    expect(await second.text()).toContain("cached count 1");
    const invalidated = await fetch(`${base}/api/invalidate`, {
      body: JSON.stringify({ tag: "numbers" }),
      headers: { "content-type": "application/json" },
      method: "POST",
    });
    expect(invalidated.status).toBe(200);
    const third = await fetch(`${base}/cached`);
    expect(await third.text()).toContain("cached count 2");
  });
});
