import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import {
  assertPageCacheStoreDeclaration,
  createPrefixedPageCacheStore,
  createPageCache,
  resolvePageCacheStore,
} from "@kamski-js/stores/internal";
import { cacheKeyFor, requestMayUseCache } from "@kamski-js/frontend/internal";
import { createMemoryPageCacheStore } from "@kamski-js/stores";
import { startDevServer } from "./dev/dev.ts";
import { startServer, type RuntimeServer } from "@kamski-js/frontend/node";
import { copyFixture, builtFixture } from "./fixture.test-helpers.ts";

describe("PageCache", () => {
  it("returns stored values until the ttl expires", () => {
    const cache = createPageCache<string>();
    cache.set("k", "v", { now: 100, tags: [], ttlMs: 1000 });
    expect(cache.get("k", 500)).toBe("v");
    expect(cache.get("k", 1099)).toBe("v");
    expect(cache.get("k", 1100)).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it("misses unknown keys", () => {
    expect(createPageCache<string>().get("nope", 0)).toBeUndefined();
  });

  it("overwrites an existing key", () => {
    const cache = createPageCache<string>();
    cache.set("k", "a", { now: 0, tags: [], ttlMs: 1000 });
    cache.set("k", "b", { now: 0, tags: [], ttlMs: 1000 });
    expect([cache.get("k", 10), cache.size]).toEqual(["b", 1]);
  });

  it("invalidates entries by tag and keeps the others", () => {
    const cache = createPageCache<string>();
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
    cache.invalidateTags(["numbers"]);
  });

  it("does not invalidate a re-set entry through a former co-tag", () => {
    const cache = createPageCache<string>();
    cache.set("a", "1", { now: 0, tags: ["numbers", "other"], ttlMs: 1000 });
    cache.invalidateTags(["numbers"]);
    cache.set("a", "2", { now: 0, tags: [], ttlMs: 1000 });
    cache.invalidateTags(["other"]);
    expect(cache.get("a", 10)).toBe("2");
  });

  it("snapshots tags at set time so later mutation of the array has no effect", () => {
    const cache = createPageCache<string>(),
      tags = ["numbers", "other"];
    cache.set("a", "1", { now: 0, tags, ttlMs: 1000 });
    tags[0] = "mutated";
    tags.push("extra");
    cache.invalidateTags(["mutated", "extra"]);
    expect(cache.get("a", 10)).toBe("1");
    cache.invalidateTags(["numbers"]);
    expect(cache.get("a", 10)).toBeUndefined();
    cache.invalidateTags(["other"]);
    expect(cache.size).toBe(0);
  });

  it("reindexes tags on overwrite, expiry, and repeated invalidation", () => {
    const cache = createPageCache<string>();
    cache.set("a", "1", { now: 0, tags: ["old", "old"], ttlMs: 1000 });
    cache.set("a", "2", { now: 0, tags: ["new"], ttlMs: 1000 });
    cache.set("b", "3", { now: 0, tags: ["new", "shared"], ttlMs: 10 });
    cache.invalidateTags(["old", "missing"]);
    expect(cache.get("a", 5)).toBe("2");
    expect(cache.get("b", 20)).toBeUndefined();
    cache.invalidateTags(["shared", "new", "new"]);
    expect(cache.size).toBe(0);
    cache.set("c", "4", { now: 0, tags: ["new"], ttlMs: 1000 });
    cache.clear();
    cache.invalidateTags(["new"]);
    expect(cache.size).toBe(0);
  });
});

describe("cacheKeyFor and requestMayUseCache", () => {
  const noVary = { tags: [], ttlMs: 1000, varyHeaders: [], varyQuery: [] },
    plain = new Request("http://localhost/x");

  it("distinguishes patterns and paths", () => {
    expect(cacheKeyFor("gen\n/users/[id]\n/users/7", plain, noVary)).not.toBe(
      cacheKeyFor("gen\n/users/[id]\n/users/8", plain, noVary),
    );
    expect(cacheKeyFor("gen\n/a\n/a", plain, noVary)).not.toBe(
      cacheKeyFor("gen\n/b\n/a", plain, noVary),
    );
  });

  it("allows anonymous requests and refuses authenticated ones", () => {
    expect(requestMayUseCache(new Request("http://localhost/x"), noVary)).toBe(true);
    expect(
      requestMayUseCache(
        new Request("http://localhost/x", { headers: { authorization: "Bearer token" } }),
        noVary,
      ),
    ).toBe(false);
    expect(
      requestMayUseCache(new Request("http://localhost/x", { headers: { cookie: "a=1" } }), noVary),
    ).toBe(false);
    expect(requestMayUseCache(new Request("http://localhost/x?q=1"), noVary)).toBe(false);
  });

  it("keys declared vary dimensions and ignores undeclared query parameters", () => {
    const declaration = {
        tags: [],
        ttlMs: 1000,
        varyHeaders: ["accept-language"],
        varyQuery: ["q"],
      },
      cat = new Request("http://localhost/search?q=cat&utm_source=a", {
        headers: { "accept-language": "ja" },
      }),
      dog = new Request("http://localhost/search?q=dog&utm_source=a", {
        headers: { "accept-language": "ja" },
      }),
      catOtherTracking = new Request("http://localhost/search?q=cat&utm_source=b", {
        headers: { "accept-language": "ja" },
      }),
      catEnglish = new Request("http://localhost/search?q=cat", {
        headers: { "accept-language": "en" },
      }),
      prefix = "gen\n/search\n";
    expect(requestMayUseCache(cat, declaration)).toBe(true);
    expect(cacheKeyFor(`${prefix}/search`, cat, declaration)).not.toBe(
      cacheKeyFor(`${prefix}/search`, dog, declaration),
    );
    expect(cacheKeyFor(`${prefix}/search`, cat, declaration)).toBe(
      cacheKeyFor(`${prefix}/search`, catOtherTracking, declaration),
    );
    expect(cacheKeyFor(`${prefix}/search`, cat, declaration)).not.toBe(
      cacheKeyFor(`${prefix}/search`, catEnglish, declaration),
    );
    expect(cacheKeyFor(`${prefix}/search`, cat, noVary)).toBe("gen\n/search\n/search");
    expect(cacheKeyFor(`${prefix}/search`, cat, declaration)).toBe(
      "gen\n/search\n/search\n1\n3:cat\n2:ja",
    );
    expect(
      cacheKeyFor(
        `${prefix}/search`,
        new Request("http://localhost/search?q=cat&q=dog"),
        declaration,
      ),
    ).toBe("gen\n/search\n/search\n2\n3:cat\n3:dog\n-");
  });
});

describe("cached load pages over HTTP", () => {
  let server: RuntimeServer;
  let base = "";
  beforeAll(async () => {
    server = await startServer(await builtFixture("mini-cache"), { port: 0 });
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

  it("keys the cache by declared query parameters", async () => {
    const cat = await (await fetch(`${base}/search?q=cat`)).text(),
      dog = await (await fetch(`${base}/search?q=dog`)).text(),
      catAgain = await (await fetch(`${base}/search?q=cat&utm_source=x`)).text();
    expect(cat).toContain("search cat count");
    expect(dog).toContain("search dog count");
    expect(dog).not.toBe(cat);
    expect(catAgain).toBe(cat);
  });

  it("re-runs load on every request for pages without a declaration", async () => {
    const first = await fetch(`${base}/plain`);
    expect(await first.text()).toContain("plain count 5");
    const second = await fetch(`${base}/plain`);
    expect(await second.text()).toContain("plain count 6");
  });
});

describe("page cache under a CSP nonce", () => {
  it("renders fresh and never stores a nonce-bearing response", async () => {
    const server = await startServer(await builtFixture("mini-cache-nonce"), { port: 0 });
    try {
      const base = `http://127.0.0.1:${server.port}`;
      const first = await fetch(`${base}/cached`);
      const firstPolicy = first.headers.get("content-security-policy") ?? "";
      expect(await first.text()).toContain("cached count 1");
      const second = await fetch(`${base}/cached`);
      const secondPolicy = second.headers.get("content-security-policy") ?? "";
      expect(await second.text()).toContain("cached count 2");
      expect(firstPolicy).toContain("'nonce-");
      expect(secondPolicy).toContain("'nonce-");
      expect(secondPolicy).not.toBe(firstPolicy);
    } finally {
      await server.close();
    }
  }, 60_000);
});

describe("page cache invalidation from app code over HTTP", () => {
  let server: RuntimeServer;
  let base = "";
  beforeAll(async () => {
    server = await startServer(await builtFixture("mini-cache-invalidate"), { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  async function invalidate(tag: string): Promise<void> {
    const init = {
      body: JSON.stringify({ tag }),
      headers: { "content-type": "application/json" },
      method: "POST",
    };
    const response = await fetch(`${base}/api/invalidate`, init);
    expect(response.status).toBe(200);
  }

  it("re-renders cached pages after declared and load-returned tags are invalidated", async () => {
    expect(await (await fetch(`${base}/cached`)).text()).toContain("cached count 1");
    expect(await (await fetch(`${base}/cached`)).text()).toContain("cached count 1");
    await invalidate("numbers");
    expect(await (await fetch(`${base}/cached`)).text()).toContain("cached count 2");
    expect(await (await fetch(`${base}/dynamic`)).text()).toContain("dynamic count 3");
    expect(await (await fetch(`${base}/dynamic`)).text()).toContain("dynamic count 3");
    await invalidate("dynamic:page");
    expect(await (await fetch(`${base}/dynamic`)).text()).toContain("dynamic count 4");
  });
});

describe("page cache store declarations", () => {
  it("accepts a store instance and a factory", () => {
    const store = createMemoryPageCacheStore();
    expect(() => {
      assertPageCacheStoreDeclaration(store);
    }).not.toThrow();
    expect(() => {
      assertPageCacheStoreDeclaration(() => store);
    }).not.toThrow();
    expect(resolvePageCacheStore(store, undefined)).toBe(store);
    expect(resolvePageCacheStore((env: unknown) => (env === "x" ? store : store), "x")).toBe(store);
  });

  it("rejects declarations that are neither a store nor a factory", () => {
    const partials = [
      { get: () => undefined, set: () => undefined },
      { get: () => undefined, invalidateTags: () => undefined },
      { set: () => undefined, invalidateTags: () => undefined },
      { get: 1, set: () => undefined, invalidateTags: () => undefined },
      { get: () => undefined, set: 1, invalidateTags: () => undefined },
      { get: () => undefined, set: () => undefined, invalidateTags: 1 },
    ];
    for (const bad of [undefined, null, 42, {}, { get: () => undefined }, ...partials]) {
      expect(() => {
        assertPageCacheStoreDeclaration(bad);
      }).toThrow("pageCacheStore must be a page cache store");
    }
    expect(() => resolvePageCacheStore(42, undefined)).toThrow(
      'pageCacheStore must be a page cache store (get/set/invalidateTags, declaring scope "process", "host", or "shared") or a function returning one',
    );
    expect(() => resolvePageCacheStore(() => ({}), undefined)).toThrow(
      "pageCacheStore must resolve to a page cache store",
    );
  });
});

describe("declared page cache store", () => {
  it("resolves the factory in production and surfaces its failure", async () => {
    const server = await startServer(await builtFixture("mini-cache-store"), { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/cached`);
      expect(res.status).toBe(500);
    } finally {
      await server.close();
    }
  }, 60_000);

  it("rejects a malformed declaration when the entry loads", async () => {
    await expect(builtFixture("mini-cache-bad-store")).rejects.toThrow(
      "pageCacheStore must be a page cache store",
    );
  }, 60_000);
});

describe("prefixed page cache store", () => {
  it("prefixes keys and tags", async () => {
    const seen: string[] = [];
    const backing = createMemoryPageCacheStore();
    const recording = {
      scope: "process" as const,
      get: async (key: string) => {
        seen.push(`get ${key}`);
        const hit = await backing.get(key);
        return hit;
      },
      invalidateTags: async (tags: readonly string[]): Promise<void> => {
        seen.push(`invalidate ${tags.join(",")}`);
        await backing.invalidateTags(tags);
      },
      set: async (
        key: string,
        value: Parameters<typeof backing.set>[1],
        options: Parameters<typeof backing.set>[2],
      ): Promise<void> => {
        seen.push(`set ${key}`);
        await backing.set(key, value, options);
      },
    };
    const store = createPrefixedPageCacheStore(recording, "dev:build:");
    const page = {
      meta: undefined,
      page: { bodyHtml: "<p>x</p>", islands: [] },
      title: "x",
    } as Parameters<typeof store.set>[1];
    await store.set("/cached\n/cached", page, { tags: ["numbers"], ttlMs: 60_000 });
    expect(await store.get("/cached\n/cached")).toEqual(page);
    await store.invalidateTags(["numbers"]);
    expect(await store.get("/cached\n/cached")).toBeUndefined();
    expect(seen).toEqual([
      "set dev:build:/cached\n/cached",
      "get dev:build:/cached\n/cached",
      "invalidate dev:build:numbers",
      "get dev:build:/cached\n/cached",
    ]);
  });
});

function devSetKeys(): string[] {
  const holder = globalThis as { kamskiDevCacheStore?: { setKeys: string[] } };
  return holder.kamskiDevCacheStore?.setKeys ?? [];
}

describe("page cache in dev", () => {
  it("resolves the declared store in dev and surfaces its failure", async () => {
    const server = await startDevServer(await copyFixture("mini-cache-store"), { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/cached`);
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("the declared page cache store factory was resolved");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("uses the declared store in dev and hides it behind a fresh prefix after an edit", async () => {
    const holder = globalThis as {
      kamskiDevCacheLoads?: number;
      kamskiDevCacheStore?: { setKeys: string[] };
    };
    delete holder.kamskiDevCacheLoads;
    delete holder.kamskiDevCacheStore;
    const app = await copyFixture("mini-cache-dev-store");
    const server = await startDevServer(app, { port: 0 });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      const first = await fetch(`${base}/cached`);
      expect(first.status).toBe(200);
      expect(await first.text()).toContain("cached count 1");
      const second = await fetch(`${base}/cached`);
      expect(await second.text()).toContain("cached count 1");
      expect(devSetKeys()).toHaveLength(1);
      expect(devSetKeys()[0]).toMatch(/^dev:[0-9a-f-]{36}:[0-9a-f-]{36}\n\/cached\n\/cached$/u);
      const routeFile = join(app, "routes", "cached.tsx");
      const original = await readFile(routeFile, "utf8");
      await writeFile(routeFile, original.replace("cached count", "edited count"));
      const untilEdited = async (attemptsLeft: number): Promise<boolean> => {
        const res = await fetch(`${base}/cached`);
        if ((await res.text()).includes("edited count 2")) {
          return true;
        }
        if (attemptsLeft <= 0) {
          return false;
        }
        await new Promise((resolvePromise) => {
          setTimeout(resolvePromise, 250);
        });
        return untilEdited(attemptsLeft - 1);
      };
      expect(await untilEdited(120)).toBe(true);
      const keys = devSetKeys();
      expect(keys).toHaveLength(2);
      expect(keys[1]).not.toBe(keys[0]);
    } finally {
      await server.close();
      delete holder.kamskiDevCacheLoads;
      delete holder.kamskiDevCacheStore;
    }
  }, 90_000);
});
