import { describe, expect, it, vi } from "vite-plus/test";
import { createMemorySessionStore, type SessionStore } from "@kamski-js/stores";
import { takeQueuedSetCookies } from "@kamski-js/core/internal";
import {
  cookiePair,
  manager,
  requestWithCookie,
  type SessionData as Data,
} from "./session.test-helpers.ts";

const T0 = 1_700_000_000_000;

function deletingOnUpdateStore(): { inner: SessionStore<Data>; store: SessionStore<Data> } {
  const inner = createMemorySessionStore<Data>();
  return {
    inner,
    store: {
      scope: "process",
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

  it("returns no session when the delete lands during renewal without the capability", async () => {
    const inner = createMemorySessionStore<Data>();
    let reads = 0;
    const store: SessionStore<Data> = {
        scope: "process",
        delete: async (id: string): Promise<void> => inner.delete(id),
        get: async (id: string) => {
          reads += 1;
          return reads >= 3 ? undefined : inner.get(id);
        },
        set: async (id: string, data: Data, options): Promise<void> => inner.set(id, data, options),
      },
      sessions = manager({ slidingExpiration: true, store, ttlSeconds: 3600 }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie);
      now.mockReturnValue(T0 + 2000 * 1000);
      const request = requestWithCookie(pair, "/me");
      await expect(sessions.readSession(request)).resolves.toBeNull();
      expect(takeQueuedSetCookies(request)).toEqual([]);
    } finally {
      now.mockRestore();
    }
  });

  it("keeps a missing session missing through updateSession on a store without the capability", async () => {
    const inner = createMemorySessionStore<Data>(),
      store: SessionStore<Data> = {
        scope: "process",
        delete: async (id: string): Promise<void> => inner.delete(id),
        get: async (id: string) => inner.get(id),
        set: async (id: string, data: Data, options): Promise<void> => inner.set(id, data, options),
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
        scope: "process",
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
