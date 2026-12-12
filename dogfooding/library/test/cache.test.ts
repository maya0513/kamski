import { createMemoryPageCacheStore, type CachedPage } from "@kamski-js/frontend";
import { describe, expect, it } from "vitest";
import { bindPageCacheStore, currentPageCacheStore } from "../.kamski/page-cache.ts";
import { call, logIn, makeApp } from "./helpers.ts";

function cachedPage(title: string): CachedPage {
  return { meta: undefined, page: { bodyHtml: `<p>${title}</p>`, islands: [] }, title };
}

describe("page cache invalidation", () => {
  it("borrowing invalidates the books tag and leaves other tags alone", async () => {
    const store = createMemoryPageCacheStore();
    bindPageCacheStore(store);
    await store.set("books", cachedPage("Books"), { tags: ["books"], ttlMs: 60000 });
    await store.set("authors", cachedPage("Authors"), { tags: ["authors"], ttlMs: 60000 });
    expect((await currentPageCacheStore().get("books"))?.title).toBe("Books");

    const app = makeApp();
    const theo = await logIn(app, "theo@library.example", "reading-card");
    const response = await call(app, "POST", "/api/books/slow-roads/borrow", {
      cookie: theo.cookie,
      csrf: theo.csrf,
    });
    expect(response.status).toBe(200);
    expect(await store.get("books")).toBeUndefined();
    expect((await store.get("authors"))?.title).toBe("Authors");
  });

  it("keeps cached entries when a member tries to invalidate", async () => {
    const store = createMemoryPageCacheStore();
    bindPageCacheStore(store);
    await store.set("books", cachedPage("Books"), { tags: ["books"], ttlMs: 60000 });
    const app = makeApp();
    const mina = await logIn(app, "mina@library.example", "reading-card");
    const response = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "books" },
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    expect(response.status).toBe(403);
    expect((await store.get("books"))?.title).toBe("Books");
  });

  it("a failed borrow does not invalidate", async () => {
    const store = createMemoryPageCacheStore();
    bindPageCacheStore(store);
    await store.set("books", cachedPage("Books"), { tags: ["books"], ttlMs: 60000 });
    const app = makeApp();
    const mina = await logIn(app, "mina@library.example", "reading-card");
    const response = await call(app, "POST", "/api/books/orbit-of-bees/borrow", {
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    expect(response.status).toBe(409);
    expect((await store.get("books"))?.title).toBe("Books");
  });
});
