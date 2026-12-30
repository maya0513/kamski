import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vite-plus/test";
import { createMemorySessionStore, type SessionStore } from "@kamski-js/stores";
import { createSessionManager } from "./index.ts";
import { takeQueuedSetCookies } from "@kamski-js/core/internal";
import {
  cookiePair,
  manager,
  requestWithCookie,
  type SessionData as Data,
} from "./session.test-helpers.ts";

const T0 = 1_700_000_000_000;

function signedPair(id: string): string {
  const signature = createHmac("sha256", "test-secret").update(id).digest("base64url");
  return `kamski_session=${id}.${signature}`;
}

describe("slidingExpiration maxLifetimeSeconds validation", () => {
  it("requires maxLifetimeSeconds greater than ttlSeconds", () => {
    const store = createMemorySessionStore<Data>();
    for (const maxLifetimeSeconds of [0, -1, 3599, 3600, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        createSessionManager<Data>({
          secret: "ssssssssssssssssssssssssssssssss",
          slidingExpiration: { maxLifetimeSeconds },
          store,
          ttlSeconds: 3600,
        }),
      ).toThrow("slidingExpiration maxLifetimeSeconds must be greater than ttlSeconds");
    }
    expect(() =>
      createSessionManager<Data>({
        secret: "ssssssssssssssssssssssssssssssss",
        slidingExpiration: { maxLifetimeSeconds: 3601 },
        store,
        ttlSeconds: 3600,
      }),
    ).not.toThrow();
    expect(() =>
      createSessionManager<Data>({
        secret: "ssssssssssssssssssssssssssssssss",
        slidingExpiration: { maxLifetimeSeconds: undefined },
        store,
        ttlSeconds: 3600,
      }),
    ).not.toThrow();
  });
});

describe("sliding expiration absolute cap", () => {
  it("embeds the creation time in the session id only when a cap is set", async () => {
    const store = createMemorySessionStore<Data>(),
      capped = manager({
        slidingExpiration: { maxLifetimeSeconds: 5400 },
        ttlSeconds: 3600,
        store,
      }),
      uncapped = manager({ ttlSeconds: 3600, store, slidingExpiration: true }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session } = await capped.createSession({ userId: "7" });
      expect(session.id.startsWith(`${T0}.`)).toBe(true);
      const plain = await uncapped.createSession({ userId: "7" });
      expect(plain.session.id).not.toContain(".");
    } finally {
      now.mockRestore();
    }
  });

  it("truncates renewal expiry and cookie Max-Age at the cap", async () => {
    const store = createMemorySessionStore<Data>(),
      sessions = manager({
        slidingExpiration: { maxLifetimeSeconds: 5400 },
        ttlSeconds: 3600,
        store,
      }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session, setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie);
      now.mockReturnValue(T0 + 1800 * 1000);
      const first = requestWithCookie(pair, "/me");
      await expect(sessions.readSession(first)).resolves.toEqual({
        data: { userId: "7" },
        id: session.id,
      });
      expect(takeQueuedSetCookies(first)[0]).toContain("Max-Age=3600");
      await expect(store.get(session.id)).resolves.toEqual({
        data: { userId: "7" },
        expiresAt: T0 + 5400 * 1000,
      });
      now.mockReturnValue(T0 + 5300 * 1000 + 500);
      const second = requestWithCookie(pair, "/me");
      await sessions.readSession(second);
      const cookies = takeQueuedSetCookies(second);
      expect(cookies).toHaveLength(2);
      expect(cookies[0]).toContain("Max-Age=99");
      expect(cookies[1]).toContain("Max-Age=99");
      await expect(store.get(session.id)).resolves.toEqual({
        data: { userId: "7" },
        expiresAt: T0 + 5400 * 1000,
      });
    } finally {
      now.mockRestore();
    }
  });

  it("renews for the full ttl while the remaining cap exceeds it", async () => {
    const store = createMemorySessionStore<Data>(),
      sessions = manager({
        ttlSeconds: 3600,
        store,
        slidingExpiration: { maxLifetimeSeconds: 10_000 },
      }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session, setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie);
      now.mockReturnValue(T0 + 1800 * 1000);
      const request = requestWithCookie(pair, "/me");
      await sessions.readSession(request);
      expect(takeQueuedSetCookies(request)[0]).toContain("Max-Age=3600");
      await expect(store.get(session.id)).resolves.toEqual({
        data: { userId: "7" },
        expiresAt: T0 + 5400 * 1000,
      });
    } finally {
      now.mockRestore();
    }
  });

  it("expires at exactly the cap even when the stored entry lives longer", async () => {
    const store = createMemorySessionStore<Data>(),
      sessions = manager({
        slidingExpiration: { maxLifetimeSeconds: 5400 },
        ttlSeconds: 3600,
        store,
      }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session, setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie);
      await store.set(session.id, { userId: "7" }, { ttlSeconds: 100_000 });
      now.mockReturnValue(T0 + 5400 * 1000 - 1);
      await expect(sessions.readSession(requestWithCookie(pair, "/me"))).resolves.toEqual({
        data: { userId: "7" },
        id: session.id,
      });
      now.mockReturnValue(T0 + 5400 * 1000);
      await expect(sessions.readSession(requestWithCookie(pair, "/me"))).resolves.toBeNull();
      await expect(store.get(session.id)).resolves.toBeUndefined();
    } finally {
      now.mockRestore();
    }
  });
});

describe("sliding expiration absolute cap expiry", () => {
  it("applies the cap to an entry stored without expiry", async () => {
    const store = createMemorySessionStore<Data>(),
      sessions = manager({
        slidingExpiration: { maxLifetimeSeconds: 5400 },
        ttlSeconds: 3600,
        store,
      }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session, setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie);
      await store.set(session.id, { userId: "7" });
      now.mockReturnValue(T0 + 3000 * 1000);
      const request = requestWithCookie(pair, "/me");
      await expect(sessions.readSession(request)).resolves.toEqual({
        data: { userId: "7" },
        id: session.id,
      });
      expect(takeQueuedSetCookies(request)).toEqual([]);
      now.mockReturnValue(T0 + 5400 * 1000);
      await expect(sessions.readSession(requestWithCookie(pair, "/me"))).resolves.toBeNull();
      await expect(store.get(session.id)).resolves.toBeUndefined();
    } finally {
      now.mockRestore();
    }
  });

  it("rejects and deletes sessions whose id carries no creation time", async () => {
    const store = createMemorySessionStore<Data>(),
      capped = manager({
        slidingExpiration: { maxLifetimeSeconds: 5400 },
        ttlSeconds: 3600,
        store,
      }),
      uncapped = manager({ ttlSeconds: 3600, store, slidingExpiration: true }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session, setCookie } = await uncapped.createSession({ userId: "7" }),
        plainRequest = requestWithCookie(cookiePair(setCookie), "/me");
      await expect(capped.readSession(plainRequest)).resolves.toBeNull();
      await expect(store.get(session.id)).resolves.toBeUndefined();
      const malformed = ["abc.def", "0.abc", "123.", ".abc", "99999999999999999999.abc", "123"];
      await Promise.all(
        malformed.map(async (id) => {
          await store.set(id, { userId: "7" }, { ttlSeconds: 3600 });
          const request = requestWithCookie(signedPair(id), "/me");
          await expect(capped.readSession(request)).resolves.toBeNull();
        }),
      );
    } finally {
      now.mockRestore();
    }
  });
});

describe("updateSession under the absolute cap", () => {
  it("truncates the stored expiry at the cap", async () => {
    const store = createMemorySessionStore<Data>(),
      sessions = manager({
        slidingExpiration: { maxLifetimeSeconds: 5400 },
        ttlSeconds: 3600,
        store,
      }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session } = await sessions.createSession({ userId: "7" });
      now.mockReturnValue(T0 + 3000 * 1000);
      await sessions.updateSession(session.id, { userId: "8" });
      await expect(store.get(session.id)).resolves.toEqual({
        data: { userId: "8" },
        expiresAt: T0 + 5400 * 1000,
      });
    } finally {
      now.mockRestore();
    }
  });

  it("deletes instead of updating at or after the cap", async () => {
    const store = createMemorySessionStore<Data>(),
      sessions = manager({
        slidingExpiration: { maxLifetimeSeconds: 5400 },
        ttlSeconds: 3600,
        store,
      }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session } = await sessions.createSession({ userId: "7" });
      now.mockReturnValue(T0 + 5400 * 1000);
      await sessions.updateSession(session.id, { userId: "8" });
      await expect(store.get(session.id)).resolves.toBeUndefined();
      await store.set("plain-id", { userId: "7" }, { ttlSeconds: 3600 });
      await sessions.updateSession("plain-id", { userId: "8" });
      await expect(store.get("plain-id")).resolves.toBeUndefined();
      now.mockReturnValue(T0);
      const later = await sessions.createSession({ userId: "7" });
      await store.set(later.session.id, { userId: "7" }, { ttlSeconds: 10_000 });
      now.mockReturnValue(T0 + 5401 * 1000);
      await sessions.updateSession(later.session.id, { userId: "8" });
      now.mockReturnValue(T0);
      await expect(store.get(later.session.id)).resolves.toBeUndefined();
    } finally {
      now.mockRestore();
    }
  });

  it("keeps the full ttl on update without a cap", async () => {
    const store = createMemorySessionStore<Data>(),
      sliding = manager({ ttlSeconds: 3600, store, slidingExpiration: true }),
      plain = manager({ ttlSeconds: 3600, store, slidingExpiration: undefined }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const a = await sliding.createSession({ userId: "7" }),
        b = await plain.createSession({ userId: "7" });
      now.mockReturnValue(T0 + 1000 * 1000);
      await sliding.updateSession(a.session.id, { userId: "8" });
      await plain.updateSession(b.session.id, { userId: "8" });
      await expect(store.get(a.session.id)).resolves.toEqual({
        data: { userId: "8" },
        expiresAt: T0 + 4600 * 1000,
      });
      await expect(store.get(b.session.id)).resolves.toEqual({
        data: { userId: "8" },
        expiresAt: T0 + 4600 * 1000,
      });
    } finally {
      now.mockRestore();
    }
  });
});

describe("sliding expiration cap id shape", () => {
  it("rejects ids whose creation-time prefix is not plain digits", async () => {
    const store = createMemorySessionStore<Data>(),
      capped = manager({
        slidingExpiration: { maxLifetimeSeconds: 5400 },
        ttlSeconds: 3600,
        store,
      }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const malformed = [`${T0}.`, `${T0} .abc`];
      await Promise.all(
        malformed.map(async (id) => {
          await store.set(id, { userId: "7" }, { ttlSeconds: 3600 });
          const request = requestWithCookie(signedPair(id), "/me");
          await expect(capped.readSession(request)).resolves.toBeNull();
        }),
      );
      const spaced = ` ${T0}.abc`;
      await store.set(spaced, { userId: "7" }, { ttlSeconds: 3600 });
      await capped.updateSession(spaced, { userId: "8" });
      await expect(store.get(spaced)).resolves.toBeUndefined();
    } finally {
      now.mockRestore();
    }
  });

  it("deletes without writing when updating at exactly the cap", async () => {
    const inner = createMemorySessionStore<Data>();
    let sets = 0,
      deletes = 0;
    const store: SessionStore<Data> = {
        scope: "process",
        delete: async (id: string): Promise<void> => {
          deletes += 1;
          await inner.delete(id);
        },
        get: async (id: string) => inner.get(id),
        set: async (id: string, data: Data, options): Promise<void> => {
          sets += 1;
          await inner.set(id, data, options);
        },
      },
      sessions = manager({
        slidingExpiration: { maxLifetimeSeconds: 5400 },
        ttlSeconds: 3600,
        store,
      }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session } = await sessions.createSession({ userId: "7" });
      sets = 0;
      now.mockReturnValue(T0 + 5400 * 1000);
      await sessions.updateSession(session.id, { userId: "8" });
      expect(deletes).toBe(1);
      expect(sets).toBe(0);
      await expect(inner.get(session.id)).resolves.toBeUndefined();
    } finally {
      now.mockRestore();
    }
  });
});
