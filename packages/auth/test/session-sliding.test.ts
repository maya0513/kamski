import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vite-plus/test";
import { createDispatcher, defineEndpoint, json, type Endpoint } from "@kamski-js/backend";
import { createSessionManager, type SessionManager } from "../src/index.ts";
import { createMemorySessionStore, type SessionStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import { takeQueuedSetCookies } from "@kamski-js/core/internal";
import { entryOf } from "./dispatch-helpers.ts";
import {
  cookiePair,
  manager,
  requestWithCookie,
  type SessionData as Data,
} from "./session-helpers.ts";

const T0 = 1_700_000_000_000;

function countingStore(): { store: SessionStore<Data>; writes(): number } {
  const inner = createMemorySessionStore<Data>();
  let writes = 0;
  return {
    store: {
      delete: async (id: string): Promise<void> => inner.delete(id),
      get: async (id: string) => inner.get(id),
      set: async (id: string, data: Data, options): Promise<void> => {
        writes += 1;
        await inner.set(id, data, options);
      },
    },
    writes: (): number => writes,
  };
}

function meEndpoint(
  sessions: SessionManager<Data>,
  handler: (destroy: () => Promise<void>) => Promise<{ ok: boolean } | Response>,
): Endpoint {
  return defineEndpoint(
    {
      auth: { requires: [sessions.sessionRequirement()] },
      method: "GET",
      output: v.object({ ok: v.boolean() }),
      path: "/me",
    },
    async (_input, _ctx, [session]) => handler(async () => session.destroy()),
  );
}

const dispatchOf = (ep: Endpoint): ((request: Request) => Promise<Response>) =>
  createDispatcher([entryOf(ep)], null);

describe("slidingExpiration option validation", () => {
  it("requires a positive ttlSeconds", () => {
    const store = createMemorySessionStore<Data>();
    for (const options of [
      { slidingExpiration: true },
      { slidingExpiration: {}, ttlSeconds: 0 },
      { slidingExpiration: true, ttlSeconds: Number.POSITIVE_INFINITY },
    ] as const) {
      expect(() =>
        createSessionManager<Data>({
          secret: "ssssssssssssssssssssssssssssssss",
          store,
          ...options,
        }),
      ).toThrow(TypeError);
    }
  });

  it("requires renewWithinSeconds between 0 and ttlSeconds", () => {
    const store = createMemorySessionStore<Data>();
    for (const renewWithinSeconds of [0, -1, 3600, 7200, Number.NaN]) {
      expect(() =>
        createSessionManager<Data>({
          secret: "ssssssssssssssssssssssssssssssss",
          slidingExpiration: { renewWithinSeconds },
          store,
          ttlSeconds: 3600,
        }),
      ).toThrow(
        "slidingExpiration renewWithinSeconds must be greater than 0 and less than ttlSeconds",
      );
    }
  });

  it("accepts false and an empty options object without a ttl requirement on false", () => {
    const store = createMemorySessionStore<Data>();
    expect(() =>
      createSessionManager<Data>({
        secret: "ssssssssssssssssssssssssssssssss",
        slidingExpiration: false,
        store,
      }),
    ).not.toThrow();
    expect(() =>
      createSessionManager<Data>({
        secret: "ssssssssssssssssssssssssssssssss",
        slidingExpiration: { renewWithinSeconds: undefined },
        store,
        ttlSeconds: 3600,
      }),
    ).not.toThrow();
  });
});

describe("sliding expiration renewal", () => {
  it("does not renew while more than half the ttl remains", async () => {
    const counted = countingStore(),
      sessions = manager({ slidingExpiration: true, ttlSeconds: 3600, store: counted.store }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie),
        dispatch = dispatchOf(meEndpoint(sessions, async () => ({ ok: true })));
      now.mockReturnValue(T0 + 1799 * 1000);
      const response = await dispatch(requestWithCookie(pair, "/me"));
      expect(response.status).toBe(200);
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(counted.writes()).toBe(1);
    } finally {
      now.mockRestore();
    }
  });

  it("renews at exactly half the ttl, keeping the id and CSRF token", async () => {
    const counted = countingStore(),
      sessions = manager({ slidingExpiration: true, ttlSeconds: 3600, store: counted.store }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { csrfSetCookie, session, setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie),
        csrfPair = cookiePair(csrfSetCookie),
        dispatch = dispatchOf(meEndpoint(sessions, async () => ({ ok: true })));
      now.mockReturnValue(T0 + 1800 * 1000);
      const response = await dispatch(requestWithCookie(pair, "/me"));
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true });
      expect(response.headers.getSetCookie()).toEqual([
        `${pair}; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600; Secure`,
        `${csrfPair}; Path=/; SameSite=Lax; Max-Age=3600; Secure`,
      ]);
      expect(counted.writes()).toBe(2);
      await expect(counted.store.get(session.id)).resolves.toEqual({
        data: { userId: "7" },
        expiresAt: T0 + 1800 * 1000 + 3600 * 1000,
      });
      const again = await dispatch(requestWithCookie(pair, "/me"));
      expect(again.headers.get("set-cookie")).toBeNull();
      expect(counted.writes()).toBe(2);
      now.mockReturnValue(T0 + 1800 * 1000 + 3599 * 1000);
      await expect(sessions.readSession(requestWithCookie(pair, "/me"))).resolves.toEqual({
        data: { userId: "7" },
        id: session.id,
      });
    } finally {
      now.mockRestore();
    }
  });

  it("renews within a custom renewWithinSeconds window only", async () => {
    const counted = countingStore(),
      sessions = manager({
        ttlSeconds: 3600,
        store: counted.store,
        slidingExpiration: { renewWithinSeconds: 600 },
      }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie),
        dispatch = dispatchOf(meEndpoint(sessions, async () => ({ ok: true })));
      now.mockReturnValue(T0 + 2999 * 1000);
      const early = await dispatch(requestWithCookie(pair, "/me"));
      expect(early.headers.get("set-cookie")).toBeNull();
      expect(counted.writes()).toBe(1);
      now.mockReturnValue(T0 + 3000 * 1000);
      const renewed = await dispatch(requestWithCookie(pair, "/me"));
      expect(renewed.headers.getSetCookie()).toHaveLength(2);
      expect(counted.writes()).toBe(2);
    } finally {
      now.mockRestore();
    }
  });
});

describe("sliding expiration response attachment", () => {
  it("attaches the renewal cookies to a directly returned Response", async () => {
    const counted = countingStore(),
      sessions = manager({ slidingExpiration: true, ttlSeconds: 3600, store: counted.store }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie),
        dispatch = dispatchOf(meEndpoint(sessions, async () => json(200, { ok: true })));
      now.mockReturnValue(T0 + 2000 * 1000);
      const response = await dispatch(requestWithCookie(pair, "/me"));
      expect(response.status).toBe(200);
      expect(response.headers.getSetCookie()).toHaveLength(2);
      expect(response.headers.get("set-cookie")).toContain("Max-Age=3600");
    } finally {
      now.mockRestore();
    }
  });

  it("attaches the renewal cookies even when the handler then throws", async () => {
    const counted = countingStore(),
      sessions = manager({ slidingExpiration: true, ttlSeconds: 3600, store: counted.store }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie),
        dispatch = dispatchOf(
          meEndpoint(sessions, async () => {
            throw new Error("boom");
          }),
        );
      now.mockReturnValue(T0 + 2000 * 1000);
      const response = await dispatch(requestWithCookie(pair, "/me"));
      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toEqual({ error: "internal_error" });
      expect(response.headers.getSetCookie()).toHaveLength(2);
      expect(response.headers.get("set-cookie")).toContain(`${pair};`);
    } finally {
      now.mockRestore();
    }
  });

  it("queues clearing cookies after renewal cookies when the handler destroys", async () => {
    const counted = countingStore(),
      sessions = manager({ slidingExpiration: true, ttlSeconds: 3600, store: counted.store }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie),
        dispatch = dispatchOf(
          meEndpoint(sessions, async (destroy) => {
            await destroy();
            return { ok: true };
          }),
        );
      now.mockReturnValue(T0 + 2000 * 1000);
      const response = await dispatch(requestWithCookie(pair, "/me"));
      const cookies = response.headers.getSetCookie();
      expect(cookies).toHaveLength(4);
      expect(cookies[0]).toContain(`${pair};`);
      expect(cookies[2]).toContain("kamski_session=;");
      expect(cookies[2]).toContain("Max-Age=0");
      expect(cookies[3]).toContain("kamski_csrf=;");
      await expect(sessions.readSession(requestWithCookie(pair, "/me"))).resolves.toBeNull();
    } finally {
      now.mockRestore();
    }
  });

  it("renews once for concurrent reads of the same request", async () => {
    const counted = countingStore(),
      sessions = manager({ slidingExpiration: true, ttlSeconds: 3600, store: counted.store }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie),
        request = requestWithCookie(pair, "/me");
      now.mockReturnValue(T0 + 2000 * 1000);
      const [a, b] = await Promise.all([
        sessions.readSession(request),
        sessions.readSession(request),
      ]);
      expect(a).toEqual(b);
      expect(counted.writes()).toBe(2);
      expect(takeQueuedSetCookies(request)).toHaveLength(2);
    } finally {
      now.mockRestore();
    }
  });

  it("keeps the CSRF requirement passing with the original token across renewal", async () => {
    const counted = countingStore(),
      sessions = manager({ slidingExpiration: true, ttlSeconds: 3600, store: counted.store }),
      sessionReq = sessions.sessionRequirement(),
      csrfReq = sessions.csrfRequirement(sessionReq),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { csrfSetCookie, setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie),
        token = cookiePair(csrfSetCookie).slice("kamski_csrf=".length),
        ep = defineEndpoint(
          {
            auth: { requires: [sessionReq, csrfReq] },
            method: "POST",
            output: v.object({ ok: v.boolean() }),
            path: "/me",
          },
          async () => ({ ok: true }),
        ),
        dispatch = dispatchOf(ep);
      now.mockReturnValue(T0 + 2000 * 1000);
      const response = await dispatch(
        new Request("http://localhost/me", {
          headers: { cookie: pair, "x-csrf-token": token },
          method: "POST",
        }),
      );
      expect(response.status).toBe(200);
      expect(response.headers.getSetCookie()[1]).toContain(`kamski_csrf=${token};`);
    } finally {
      now.mockRestore();
    }
  });
});

describe("sliding expiration opt-in boundaries", () => {
  it("does not renew when sliding expiration is not enabled", async () => {
    const counted = countingStore(),
      sessions = manager({ ttlSeconds: 3600, store: counted.store, slidingExpiration: undefined }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie),
        dispatch = dispatchOf(meEndpoint(sessions, async () => ({ ok: true })));
      now.mockReturnValue(T0 + 3500 * 1000);
      const response = await dispatch(requestWithCookie(pair, "/me"));
      expect(response.status).toBe(200);
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(counted.writes()).toBe(1);
      now.mockReturnValue(T0 + 3600 * 1000);
      await expect(sessions.readSession(requestWithCookie(pair, "/me"))).resolves.toBeNull();
    } finally {
      now.mockRestore();
    }
  });

  it("does not renew an entry stored without expiry", async () => {
    const counted = countingStore(),
      sessions = manager({ slidingExpiration: true, ttlSeconds: 3600, store: counted.store }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session, setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie);
      await counted.store.set(session.id, { userId: "7" });
      const writes = counted.writes();
      now.mockReturnValue(T0 + 3500 * 1000);
      const request = requestWithCookie(pair, "/me");
      await expect(sessions.readSession(request)).resolves.toEqual({
        data: { userId: "7" },
        id: session.id,
      });
      expect(counted.writes()).toBe(writes);
      expect(takeQueuedSetCookies(request)).toEqual([]);
    } finally {
      now.mockRestore();
    }
  });

  it("does not resurrect an already expired entry", async () => {
    let writes = 0;
    const store: SessionStore<Data> = {
        delete: async (): Promise<void> => {},
        get: async () => ({ data: { userId: "9" }, expiresAt: T0 }),
        set: async (): Promise<void> => {
          writes += 1;
        },
      },
      sessions = manager({ slidingExpiration: true, ttlSeconds: 3600, store }),
      signature = createHmac("sha256", "test-secret").update("a").digest("base64url"),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      await expect(
        sessions.readSession(requestWithCookie(`kamski_session=a.${signature}`, "/me")),
      ).resolves.toBeNull();
      expect(writes).toBe(0);
    } finally {
      now.mockRestore();
    }
  });
});
