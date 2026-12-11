import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { KvNamespaceLike } from "@kamski-js/backend";
import { bench, group, run } from "mitata";
import {
  createMemoryPageCacheStore,
  type CachedPage,
  type PageCacheStore,
} from "../src/routing/page-cache.ts";
import { createD1PageCacheStore } from "../src/routing/page-cache-d1.ts";
import { createKvPageCacheStore } from "../src/routing/page-cache-kv.ts";
import { createSqlitePageCacheStore } from "../src/sqlite/store.ts";
import { createD1Compat } from "../test/d1-compat.ts";

const value: CachedPage = {
  meta: undefined,
  page: { bodyHtml: `<main>${"<p>cached paragraph</p>".repeat(80)}</main>`, islands: [] },
  title: "bench",
};
const populated = 1000;
const options = { tags: ["bench"], ttlMs: 3_600_000 };

function fakeKv(): KvNamespaceLike {
  const entries = new Map<string, string>();
  return {
    delete: async (key: string): Promise<void> => {
      entries.delete(key);
    },
    get: async (key: string): Promise<string | null> => entries.get(key) ?? null,
    put: async (key: string, entry: string): Promise<void> => {
      entries.set(key, entry);
    },
  };
}

const dir = mkdtempSync(join(tmpdir(), "kamski-page-cache-store-bench-"));
const sqlite = createSqlitePageCacheStore({ path: join(dir, "page-cache.db") });
const compat = createD1Compat();

const stores: { label: string; store: PageCacheStore }[] = [
  { label: "memory", store: createMemoryPageCacheStore() },
  { label: "sqlite (file)", store: sqlite },
  { label: "kv (in-memory fake)", store: createKvPageCacheStore(fakeKv()) },
  { label: "d1 (node:sqlite compat)", store: createD1PageCacheStore(compat.db) },
];

async function populate(store: PageCacheStore, index: number): Promise<void> {
  if (index >= populated) {
    return;
  }
  await store.set(`page-${index}`, value, { tags: [`tag-${index % 10}`], ttlMs: 3_600_000 });
  await populate(store, index + 1);
}

await Promise.all(stores.map(async ({ store }) => populate(store, 0)));

group(`page cache store (${populated} entries, ~2 KB page)`, () => {
  for (const { label, store } of stores) {
    bench(`${label} get hit`, async () => {
      await store.get("page-500");
    });
    bench(`${label} get miss`, async () => {
      await store.get("page-missing");
    });
    bench(`${label} set overwrite (1 tag)`, async () => {
      await store.set("page-500", value, options);
    });
    bench(`${label} set + invalidateTags cycle (1 tagged)`, async () => {
      await store.set("invalidate-0", value, { tags: ["invalidate"], ttlMs: 3_600_000 });
      await store.invalidateTags(["invalidate"]);
    });
  }
});

await run();
sqlite.close();
compat.close();
rmSync(dir, { force: true, recursive: true });
