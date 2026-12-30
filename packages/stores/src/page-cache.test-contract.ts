import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { CachedPage, PageCacheStore } from "./index.ts";
import { MAX_TAG_GENERATIONS, TAG_GENERATION_EPOCH_SCALE } from "./internal.ts";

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

function generationResetTest(getHandle: () => PageCacheStoreHandle): void {
  it("resets tag generations in bulk past the tracked-tag bound", async () => {
    const { store } = getHandle();
    await store.set("a", cachedPage("one"), { tags: ["book:dune"], ttlMs: 60_000 });
    const stale = await store.tagGenerations?.(["book:dune", "book:other"]);
    const entityTags = Array.from(
      { length: MAX_TAG_GENERATIONS },
      (_value, index) => `book:${index}`,
    );
    await store.invalidateTags(entityTags);
    await expect(store.tagGenerations?.(["book:0"])).resolves.toEqual([1]);
    await store.invalidateTags(["book:overflow"]);
    await expect(store.tagGenerations?.(["book:0", "book:overflow", "book:dune"])).resolves.toEqual(
      [TAG_GENERATION_EPOCH_SCALE, TAG_GENERATION_EPOCH_SCALE + 1, TAG_GENERATION_EPOCH_SCALE],
    );
    await store.set("b", cachedPage("stale"), {
      tagGenerations: stale,
      tags: ["book:dune", "book:other"],
      ttlMs: 60_000,
    });
    await expect(store.get("b")).resolves.toBeUndefined();
    const fresh = await store.tagGenerations?.(["book:dune"]);
    await store.set("b", cachedPage("fresh"), {
      tagGenerations: fresh,
      tags: ["book:dune"],
      ttlMs: 60_000,
    });
    await expect(store.get("b")).resolves.toEqual(cachedPage("fresh"));
    await store.invalidateTags(["book:dune"]);
    await expect(store.get("b")).resolves.toBeUndefined();
    await expect(store.tagGenerations?.(["book:dune"])).resolves.toEqual([
      TAG_GENERATION_EPOCH_SCALE + 1,
    ]);
  });
}

function generationBulkResetTest(getHandle: () => PageCacheStoreHandle): void {
  it("resets within one invalidation that names more tags than the bound", async () => {
    const { store } = getHandle();
    const entityTags = Array.from(
      { length: MAX_TAG_GENERATIONS + 2 },
      (_value, index) => `book:${index}`,
    );
    await store.invalidateTags(entityTags);
    await expect(
      store.tagGenerations?.([
        "book:0",
        `book:${MAX_TAG_GENERATIONS}`,
        `book:${MAX_TAG_GENERATIONS + 1}`,
      ]),
    ).resolves.toEqual([
      TAG_GENERATION_EPOCH_SCALE,
      TAG_GENERATION_EPOCH_SCALE + 1,
      TAG_GENERATION_EPOCH_SCALE + 1,
    ]);
  });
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

    it("discards a set carrying generations from before an invalidation", async () => {
      const { store } = handle;
      await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([0]);
      const stale = await store.tagGenerations?.(["numbers"]);
      await store.invalidateTags(["numbers"]);
      await expect(store.tagGenerations?.(["numbers"])).resolves.toEqual([1]);
      await store.set("a", cachedPage("stale"), {
        tagGenerations: stale,
        tags: ["numbers"],
        ttlMs: 60_000,
      });
      await expect(store.get("a")).resolves.toBeUndefined();
      const fresh = await store.tagGenerations?.(["numbers"]);
      await store.set("a", cachedPage("fresh"), {
        tagGenerations: fresh,
        tags: ["numbers"],
        ttlMs: 60_000,
      });
      await expect(store.get("a")).resolves.toEqual(cachedPage("fresh"));
    });

    it("keeps the stored page when a stale set would overwrite it", async () => {
      const { store } = handle;
      await store.set("a", cachedPage("one"), { tags: ["numbers"], ttlMs: 60_000 });
      const stale = await store.tagGenerations?.(["other"]);
      await store.invalidateTags(["other"]);
      await store.set("a", cachedPage("two"), {
        tagGenerations: stale,
        tags: ["other"],
        ttlMs: 60_000,
      });
      await expect(store.get("a")).resolves.toEqual(cachedPage("one"));
      await store.invalidateTags(["numbers"]);
      await expect(store.get("a")).resolves.toBeUndefined();
    });

    it("discards a set when one of several tag generations moved", async () => {
      const { store } = handle;
      const stale = await store.tagGenerations?.(["numbers", "other"]);
      await store.invalidateTags(["other", "other"]);
      await expect(store.tagGenerations?.(["numbers", "other"])).resolves.toEqual([0, 1]);
      await store.set("a", cachedPage("stale"), {
        tagGenerations: stale,
        tags: ["numbers", "other"],
        ttlMs: 60_000,
      });
      await expect(store.get("a")).resolves.toBeUndefined();
    });

    it("stores a set carrying an empty generation snapshot for no tags", async () => {
      const { store } = handle;
      await expect(store.tagGenerations?.([])).resolves.toEqual([]);
      await store.set("a", cachedPage("one"), { tagGenerations: [], tags: [], ttlMs: 60_000 });
      await store.invalidateTags([]);
      await expect(store.get("a")).resolves.toEqual(cachedPage("one"));
    });

    generationResetTest(() => handle);
    generationBulkResetTest(() => handle);

    it("refuses generation snapshots that do not align with the tags", async () => {
      const { store } = handle;
      await Promise.all(
        [[], [0, 0], [-1], [0.5]].map(async (tagGenerations) => {
          await expect(
            store.set("a", cachedPage("one"), {
              tagGenerations,
              tags: ["numbers"],
              ttlMs: 60_000,
            }),
          ).rejects.toThrow(
            "page cache tagGenerations must hold one non-negative integer generation per tag",
          );
        }),
      );
      await expect(store.get("a")).resolves.toBeUndefined();
    });
  });
}
