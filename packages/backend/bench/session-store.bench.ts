import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bench, group, run } from "mitata";
import { createD1SessionStore } from "../src/d1.ts";
import { createKvSessionStore, type KvNamespaceLike } from "../src/kv.ts";
import { createMemorySessionStore, type SessionStore } from "../src/session-store.ts";
import { createSqliteSessionStore } from "../src/sqlite/store.ts";
import { createD1Compat } from "../test/d1-compat.ts";

interface BenchSession {
  name: string;
  roles: string[];
}

const data: BenchSession = { name: "Ada", roles: ["admin", "editor"] };
const populated = 1000;

function fakeKv(): KvNamespaceLike {
  const entries = new Map<string, string>();
  return {
    delete: async (key: string): Promise<void> => {
      entries.delete(key);
    },
    get: async (key: string): Promise<string | null> => entries.get(key) ?? null,
    put: async (key: string, value: string): Promise<void> => {
      entries.set(key, value);
    },
  };
}

const dir = mkdtempSync(join(tmpdir(), "kamski-session-store-bench-"));
const sqlite = createSqliteSessionStore<BenchSession>({ path: join(dir, "sessions.db") });
const compat = createD1Compat();

const stores: { label: string; store: SessionStore<BenchSession> }[] = [
  { label: "memory", store: createMemorySessionStore<BenchSession>() },
  { label: "sqlite (file)", store: sqlite },
  { label: "kv (in-memory fake)", store: createKvSessionStore<BenchSession>(fakeKv()) },
  { label: "d1 (node:sqlite compat)", store: createD1SessionStore<BenchSession>(compat.db) },
];

async function populate(store: SessionStore<BenchSession>, index: number): Promise<void> {
  if (index >= populated) {
    return;
  }
  await store.set(`session-${index}`, data, { ttlSeconds: 3600 });
  await populate(store, index + 1);
}

await Promise.all(stores.map(async ({ store }) => populate(store, 0)));

group(`session store (${populated} entries)`, () => {
  for (const { label, store } of stores) {
    bench(`${label} get hit`, async () => {
      await store.get("session-500");
    });
    bench(`${label} get miss`, async () => {
      await store.get("session-missing");
    });
    bench(`${label} set overwrite`, async () => {
      await store.set("session-500", data, { ttlSeconds: 3600 });
    });
    bench(`${label} set + delete cycle`, async () => {
      await store.set("session-delete", data, { ttlSeconds: 3600 });
      await store.delete("session-delete");
    });
  }
});

await run();
sqlite.close();
compat.close();
rmSync(dir, { force: true, recursive: true });
