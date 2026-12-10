import { createMemoryPageCacheStore, type CachedPage } from "@kamski-js/frontend";
import { describe, expect, it } from "vitest";
import { bindPageCacheStore, currentPageCacheStore } from "../.kamski/page-cache.ts";
import { call, logIn, makeApp } from "./helpers.ts";

function cachedPage(title: string): CachedPage {
  return { meta: undefined, page: { html: `<p>${title}</p>` }, title } as unknown as CachedPage;
}

describe("page cache invalidation", () => {
  it("removes only entries carrying the invalidated tag", async () => {
    const store = createMemoryPageCacheStore();
    bindPageCacheStore(store);
    await store.set("status", cachedPage("Status"), {
      tags: ["console-status"],
      ttlMs: 60000,
    });
    await store.set("records", cachedPage("Records"), { tags: ["records"], ttlMs: 60000 });
    expect((await currentPageCacheStore().get("status"))?.title).toBe("Status");

    const app = makeApp();
    const admin = await logIn(app, "admin@console.example", "harbor-light");
    const response = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "console-status" },
      cookie: admin.cookie,
      csrf: admin.csrf,
    });
    expect(response.status).toBe(200);
    expect(await store.get("status")).toBeUndefined();
    expect((await store.get("records"))?.title).toBe("Records");
  });

  it("keeps cached entries when a member tries to invalidate", async () => {
    const store = createMemoryPageCacheStore();
    bindPageCacheStore(store);
    await store.set("status", cachedPage("Status"), {
      tags: ["console-status"],
      ttlMs: 60000,
    });
    const app = makeApp();
    const member = await logIn(app, "member@console.example", "paper-plane");
    const response = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "console-status" },
      cookie: member.cookie,
      csrf: member.csrf,
    });
    expect(response.status).toBe(403);
    expect((await store.get("status"))?.title).toBe("Status");
  });
});
