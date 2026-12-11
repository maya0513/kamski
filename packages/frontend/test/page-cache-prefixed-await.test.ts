import { describe, expect, it } from "vite-plus/test";
import {
  createMemoryPageCacheStore,
  createPrefixedPageCacheStore,
  type CachedPage,
  type PageCacheStore,
} from "../src/routing/page-cache.ts";

const page: CachedPage = {
  meta: undefined,
  page: { bodyHtml: "<p>cached</p>", islands: [] },
  title: "cached",
};

async function expectPending(promise: Promise<unknown>): Promise<void> {
  let settled = false;
  const observed = promise.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  expect(observed).toBeInstanceOf(Promise);
  await new Promise<void>((resolvePromise) => {
    setTimeout(resolvePromise, 10);
  });
  expect(settled).toBe(false);
}

function gatedStore(): { store: PageCacheStore; arm(): void; release(): void } {
  const inner = createMemoryPageCacheStore();
  let gate: Promise<void> | null = null,
    open: (() => void) | null = null;
  const wait = async (): Promise<void> => {
    if (gate !== null) {
      await gate;
    }
  };
  return {
    arm: (): void => {
      gate = new Promise<void>((resolvePromise) => {
        open = resolvePromise;
      });
    },
    release: (): void => {
      open?.();
      gate = null;
      open = null;
    },
    store: {
      get: async (key: string) => inner.get(key),
      invalidateTags: async (tags: readonly string[]): Promise<void> => {
        await wait();
        await inner.invalidateTags(tags);
      },
      set: async (
        key: string,
        value: CachedPage,
        options: { ttlMs: number; tags: readonly string[] },
      ): Promise<void> => {
        await wait();
        await inner.set(key, value, options);
      },
    },
  };
}

describe("prefixed page cache store awaiting", () => {
  it("does not settle set until the inner store settles", async () => {
    const gated = gatedStore(),
      store = createPrefixedPageCacheStore(gated.store, "dev:");
    gated.arm();
    const setting = store.set("/a", page, { tags: [], ttlMs: 60_000 });
    await expectPending(setting);
    gated.release();
    await setting;
    await expect(store.get("/a")).resolves.toEqual(page);
  });

  it("does not settle invalidateTags until the inner store settles", async () => {
    const gated = gatedStore(),
      store = createPrefixedPageCacheStore(gated.store, "dev:");
    await store.set("/a", page, { tags: ["t"], ttlMs: 60_000 });
    gated.arm();
    const invalidating = store.invalidateTags(["t"]);
    await expectPending(invalidating);
    gated.release();
    await invalidating;
    await expect(store.get("/a")).resolves.toBeUndefined();
  });
});
