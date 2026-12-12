import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  createD1SessionStore,
  createDeferredSessionStore,
  createKvSessionStore,
  createMemorySessionStore,
  type KvNamespaceLike,
  type SessionStore,
} from "../src/index.ts";
import { takeQueuedSetCookies } from "../src/endpoints/queued-cookies.ts";
import { createSqliteSessionStore } from "../src/sqlite/store.ts";
import { createD1Compat } from "./d1-compat.ts";
import {
  cookiePair,
  manager,
  requestWithCookie,
  type SessionData as Data,
} from "./session-helpers.ts";

const T0 = 1_700_000_000_000;

interface CasHandle {
  cleanup(): void;
  store: SessionStore<Data>;
}

function describeConditionalUpdate(label: string, make: () => CasHandle): void {
  describe(label, () => {
    it("updates a present session and reports the new expiry", async () => {
      const handle = make(),
        { store } = handle,
        now = vi.spyOn(Date, "now").mockReturnValue(T0);
      try {
        await store.set("a", { userId: "7" }, { ttlSeconds: 3600 });
        now.mockReturnValue(T0 + 1000);
        await expect(
          store.updateIfPresent?.("a", { userId: "8" }, { ttlSeconds: 3600 }),
        ).resolves.toBe(true);
        await expect(store.get("a")).resolves.toEqual({
          data: { userId: "8" },
          expiresAt: T0 + 1000 + 3600 * 1000,
        });
        await expect(store.updateIfPresent?.("a", { userId: "9" })).resolves.toBe(true);
        await expect(store.get("a")).resolves.toEqual({
          data: { userId: "9" },
          expiresAt: undefined,
        });
      } finally {
        now.mockRestore();
        handle.cleanup();
      }
    });

    it("creates nothing for a missing or deleted session", async () => {
      const handle = make(),
        { store } = handle;
      try {
        await expect(store.updateIfPresent?.("missing", { userId: "7" })).resolves.toBe(false);
        await expect(store.get("missing")).resolves.toBeUndefined();
        await store.set("a", { userId: "7" }, { ttlSeconds: 3600 });
        await store.delete("a");
        await expect(
          store.updateIfPresent?.("a", { userId: "7" }, { ttlSeconds: 3600 }),
        ).resolves.toBe(false);
        await expect(store.get("a")).resolves.toBeUndefined();
      } finally {
        handle.cleanup();
      }
    });

    it("creates nothing for an expired session", async () => {
      const handle = make(),
        { store } = handle,
        now = vi.spyOn(Date, "now").mockReturnValue(T0);
      try {
        await store.set("a", { userId: "7" }, { ttlSeconds: 10 });
        now.mockReturnValue(T0 + 10_000);
        await expect(
          store.updateIfPresent?.("a", { userId: "7" }, { ttlSeconds: 3600 }),
        ).resolves.toBe(false);
        now.mockReturnValue(T0);
        await expect(store.get("a")).resolves.toBeUndefined();
      } finally {
        now.mockRestore();
        handle.cleanup();
      }
    });
  });
}

describeConditionalUpdate("createMemorySessionStore updateIfPresent", () => ({
  cleanup: () => {},
  store: createMemorySessionStore<Data>(),
}));

describeConditionalUpdate("createSqliteSessionStore updateIfPresent", () => {
  const dir = mkdtempSync(join(tmpdir(), "kamski-cas-")),
    store = createSqliteSessionStore<Data>({ path: join(dir, "sessions.db") });
  return {
    cleanup: () => {
      store.close();
      rmSync(dir, { force: true, recursive: true });
    },
    store,
  };
});

describeConditionalUpdate("createD1SessionStore updateIfPresent", () => {
  const compat = createD1Compat();
  return {
    cleanup: () => {
      compat.close();
    },
    store: createD1SessionStore<Data>(compat.db),
  };
});

describe("conditional update capability", () => {
  it("stays unimplemented on the kv store", () => {
    const kv: KvNamespaceLike = {
        delete: async (): Promise<void> => {},
        get: async (): Promise<string | null> => null,
        put: async (): Promise<void> => {},
      },
      store = createKvSessionStore<Data>(kv);
    expect(store.updateIfPresent).toBeUndefined();
  });

  it("reports failure when the d1 batch returns no result rows", async () => {
    const compat = createD1Compat(),
      store = createD1SessionStore<Data>({
        batch: async (statements) =>
          statements.some(
            (statement) => "sql" in statement && String(statement.sql).includes("RETURNING"),
          )
            ? []
            : compat.db.batch(statements as never),
        prepare: (sql: string) => compat.db.prepare(sql),
      });
    await store.set("a", { userId: "7" });
    await expect(store.updateIfPresent?.("a", { userId: "8" })).resolves.toBe(false);
    await expect(store.get("a")).resolves.toEqual({ data: { userId: "7" }, expiresAt: undefined });
    compat.close();
  });

  it("forwards through the deferred store only when the bound store implements it", async () => {
    const deferred = createDeferredSessionStore<Data, { label: string }>({
      binding: "SESSIONS",
      create: () => createMemorySessionStore<Data>(),
      kind: "kv",
    });
    expect(deferred.store.updateIfPresent).toBeUndefined();
    deferred.bind({ SESSIONS: { label: "kv" } });
    await deferred.store.set("a", { userId: "7" });
    await expect(deferred.store.updateIfPresent?.("a", { userId: "8" })).resolves.toBe(true);
    await expect(deferred.store.get("a")).resolves.toEqual({
      data: { userId: "8" },
      expiresAt: undefined,
    });

    const plain = createDeferredSessionStore<Data, { label: string }>({
      binding: "SESSIONS",
      create: () => ({
        delete: async (): Promise<void> => {},
        get: async () => undefined,
        set: async (): Promise<void> => {},
      }),
      kind: "kv",
    });
    plain.bind({ SESSIONS: { label: "kv" } });
    expect(plain.store.updateIfPresent).toBeUndefined();
  });
});

function deletingOnUpdateStore(): { inner: SessionStore<Data>; store: SessionStore<Data> } {
  const inner = createMemorySessionStore<Data>();
  return {
    inner,
    store: {
      delete: async (id: string): Promise<void> => inner.delete(id),
      get: async (id: string) => inner.get(id),
      set: async (id: string, data: Data, options): Promise<void> => inner.set(id, data, options),
      updateIfPresent: async (id: string, data: Data, options): Promise<boolean> => {
        await inner.delete(id);
        return inner.updateIfPresent?.(id, data, options) ?? false;
      },
    },
  };
}

describe("sliding renewal against a racing delete", () => {
  it("renews through the conditional update when the session is present", async () => {
    const store = createMemorySessionStore<Data>(),
      sessions = manager({ slidingExpiration: true, store, ttlSeconds: 3600 }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session, setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie);
      now.mockReturnValue(T0 + 2000 * 1000);
      const request = requestWithCookie(pair, "/me");
      await expect(sessions.readSession(request)).resolves.toEqual({
        data: { userId: "7" },
        id: session.id,
      });
      expect(takeQueuedSetCookies(request)).toHaveLength(2);
      await expect(store.get(session.id)).resolves.toEqual({
        data: { userId: "7" },
        expiresAt: T0 + 2000 * 1000 + 3600 * 1000,
      });
    } finally {
      now.mockRestore();
    }
  });

  it("returns no session and stores nothing when the delete lands first", async () => {
    const { inner, store } = deletingOnUpdateStore(),
      sessions = manager({ slidingExpiration: true, store, ttlSeconds: 3600 }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session, setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie);
      now.mockReturnValue(T0 + 2000 * 1000);
      const request = requestWithCookie(pair, "/me");
      await expect(sessions.readSession(request)).resolves.toBeNull();
      expect(takeQueuedSetCookies(request)).toEqual([]);
      await expect(inner.get(session.id)).resolves.toBeUndefined();
    } finally {
      now.mockRestore();
    }
  });

  it("keeps a missing session missing through updateSession on a store without the capability", async () => {
    const inner = createMemorySessionStore<Data>(),
      store: SessionStore<Data> = {
        delete: async (id: string): Promise<void> => inner.delete(id),
        get: async (id: string) => inner.get(id),
        set: async (id: string, data: Data, options): Promise<void> =>
          inner.set(id, data, options),
      },
      sessions = manager({ store, ttlSeconds: 3600 });
    const { session } = await sessions.createSession({ userId: "7" });
    await inner.delete(session.id);
    await sessions.updateSession(session.id, { userId: "8" });
    await expect(inner.get(session.id)).resolves.toBeUndefined();
  });

  it("keeps an expired session expired through updateSession on a store without the capability", async () => {
    let writes = 0;
    const store: SessionStore<Data> = {
        delete: async (): Promise<void> => {},
        get: async () => ({ data: { userId: "7" }, expiresAt: Date.now() - 1 }),
        set: async (): Promise<void> => {
          writes += 1;
        },
      },
      sessions = manager({ store, ttlSeconds: 3600 });
    await sessions.updateSession("a", { userId: "8" });
    expect(writes).toBe(0);
  });

  it("keeps a deleted session deleted through updateSession", async () => {
    const { inner, store } = deletingOnUpdateStore(),
      sessions = manager({ slidingExpiration: true, store, ttlSeconds: 3600 });
    const { session } = await sessions.createSession({ userId: "7" });
    await sessions.updateSession(session.id, { userId: "8" });
    await expect(inner.get(session.id)).resolves.toBeUndefined();
  });
});
