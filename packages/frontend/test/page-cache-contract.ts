import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { CachedPage, PageCacheStore } from "../src/routing/page-cache.ts";

export function cachedPage(title: string): CachedPage {
  return {
    meta: undefined,
    page: { bodyHtml: `<p>${title}</p>`, islands: [] },
    title,
  };
}

export interface PageCacheStoreHandle {
  cleanup(): void;
  store: PageCacheStore;
}

export function describePageCacheStoreContract(
  label: string,
  make: () => PageCacheStoreHandle,
): void {
  describe(label, () => {
    let handle: PageCacheStoreHandle;
    beforeEach(() => {
      handle = make();
    });
    afterEach(() => {
      handle.cleanup();
    });

    it("stores, reads, and overwrites pages", async () => {
      const { store } = handle;
      await expect(store.get("a")).resolves.toBeUndefined();
      await store.set("a", cachedPage("one"), { tags: ["numbers"], ttlMs: 60_000 });
      await expect(store.get("a")).resolves.toEqual(cachedPage("one"));
      await store.set("a", cachedPage("two"), { tags: ["numbers"], ttlMs: 60_000 });
      await expect(store.get("a")).resolves.toEqual(cachedPage("two"));
    });

    it("expires pages once the ttl has passed", async () => {
      const { store } = handle;
      await store.set("a", cachedPage("one"), { tags: [], ttlMs: 0 });
      await expect(store.get("a")).resolves.toBeUndefined();
    });

    it("expires exactly at the ttl boundary and removes the page permanently", async () => {
      const { store } = handle,
        now = vi.spyOn(Date, "now").mockReturnValue(1000);
      try {
        await store.set("a", cachedPage("one"), { tags: [], ttlMs: 2000 });
        now.mockReturnValue(2999);
        await expect(store.get("a")).resolves.toEqual(cachedPage("one"));
        now.mockReturnValue(3000);
        await expect(store.get("a")).resolves.toBeUndefined();
        now.mockReturnValue(1000);
        await expect(store.get("a")).resolves.toBeUndefined();
      } finally {
        now.mockRestore();
      }
    });

    it("invalidates by tag and keeps other pages", async () => {
      const { store } = handle;
      await store.set("a", cachedPage("one"), { tags: ["numbers"], ttlMs: 60_000 });
      await store.set("b", cachedPage("two"), { tags: ["other"], ttlMs: 60_000 });
      await store.set("c", cachedPage("three"), { tags: ["numbers", "other"], ttlMs: 60_000 });
      await store.invalidateTags(["numbers"]);
      await expect(store.get("a")).resolves.toBeUndefined();
      await expect(store.get("b")).resolves.toEqual(cachedPage("two"));
      await expect(store.get("c")).resolves.toBeUndefined();
      await store.invalidateTags(["missing"]);
      await expect(store.get("b")).resolves.toEqual(cachedPage("two"));
    });

    it("replaces tags when a page is overwritten", async () => {
      const { store } = handle;
      await store.set("a", cachedPage("one"), { tags: ["old"], ttlMs: 60_000 });
      await store.set("b", cachedPage("other"), { tags: ["old"], ttlMs: 60_000 });
      await store.set("a", cachedPage("two"), { tags: ["new"], ttlMs: 60_000 });
      await store.set("a", cachedPage("two"), { tags: ["new"], ttlMs: 60_000 });
      await store.invalidateTags(["old"]);
      await expect(store.get("a")).resolves.toEqual(cachedPage("two"));
      await expect(store.get("b")).resolves.toBeUndefined();
      await store.invalidateTags(["new"]);
      await expect(store.get("a")).resolves.toBeUndefined();
    });
  });
}
