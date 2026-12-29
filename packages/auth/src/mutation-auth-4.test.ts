import { createMemorySessionStore, type SessionStore } from "@kamski-js/stores";
import { describe, expect, it, vi } from "vite-plus/test";
import { createSessionManager, type SessionManager } from "./index.ts";
import {
  cookiePair,
  gatedStore,
  manager,
  requestWithCookie,
  type SessionData as Data,
} from "./session.test-helpers.ts";

async function tick(): Promise<void> {
  return new Promise<void>((resolvePromise) => {
    setTimeout(resolvePromise, 20);
  });
}

describe("session manager requirement binding", () => {
  it("names the csrf requirement session dependency on a foreign session requirement", () => {
    const sessions = manager(),
      other = manager();
    expect(() => sessions.csrfRequirement(other.sessionRequirement())).toThrow(
      "csrf requirement session dependency instance mismatch: it is bound to a different session manager instance than the session requirement it must accompany",
    );
  });
});

describe("requireSession version ctx and redirect", () => {
  it("passes the app ctx to the version check and refuses a ctx-less call", async () => {
    interface VersionedData {
      userId: string;
      version: number;
    }
    const sessions = createSessionManager<VersionedData, { currentVersion: number }>({
        secret: "mutation-auth-secret-that-is-long-enough",
        store: createMemorySessionStore<VersionedData>(),
        version: {
          current: (_data, ctx) => ctx.currentVersion,
          of: (data) => data.version,
        },
      }),
      { setCookie } = await sessions.createSession({ userId: "7", version: 2 }),
      request = requestWithCookie(cookiePair(setCookie));
    await expect(
      sessions.requireSession(request, { currentVersion: 2 }, "/login"),
    ).resolves.toEqual({
      ok: true,
      session: { data: { userId: "7", version: 2 }, id: expect.any(String) },
    });
    const ctxLess = sessions as SessionManager<VersionedData, { currentVersion: number }>;
    await expect(ctxLess.requireSession(request, "/login")).rejects.toThrow(
      "session version check requires the app ctx",
    );
  });

  it("returns a protocol-relative redirect target unchanged", async () => {
    const sessions = manager();
    await expect(
      sessions.requireSession(requestWithCookie(null, "/account"), "//evil.example/login"),
    ).resolves.toEqual({ ok: false, redirectTo: "//evil.example/login" });
    const guard = await sessions.requireSession(requestWithCookie(null, "/account"), "/login//");
    expect(guard.ok).toBe(false);
    if (!guard.ok) {
      expect(guard.redirectTo).toContain("/login//");
      expect(guard.redirectTo).not.toBe("/login//");
    }
  });
});

describe("session destruction and rotation awaiting", () => {
  it("does not settle destroyPresentedSession until the delete settles", async () => {
    const gated = gatedStore(),
      sessions = manager({ store: gated.store }),
      { setCookie } = await sessions.createSession({ userId: "7" });
    gated.arm();
    let settled = false;
    const pending = sessions
      .destroyPresentedSession(requestWithCookie(cookiePair(setCookie)))
      .then((cookies) => {
        settled = true;
        return cookies;
      });
    await tick();
    expect(settled).toBe(false);
    gated.release();
    await expect(pending).resolves.not.toBeNull();
    expect(settled).toBe(true);
  });

  it("does not settle rotateSession until the store write settles", async () => {
    const gated = gatedStore(),
      sessions = manager({ store: gated.store });
    gated.arm();
    let settled = false;
    const pending = sessions
      .rotateSession(requestWithCookie(null), { userId: "7" })
      .then((created) => {
        settled = true;
        return created;
      });
    await tick();
    expect(settled).toBe(false);
    gated.release();
    await expect(pending).resolves.toMatchObject({ session: { data: { userId: "7" } } });
    expect(settled).toBe(true);
  });
});

describe("rotateSession ttl and cap", () => {
  it("records the ttl option only when a ttl is declared", async () => {
    const seen: unknown[] = [],
      inner = createMemorySessionStore<Data>(),
      recording: SessionStore<Data> = {
        scope: "process",
        delete: async (id) => inner.delete(id),
        get: async (id) => inner.get(id),
        set: async (id, data, options) => {
          seen.push(options);
          await inner.set(id, data, options);
        },
      };
    await manager({ store: recording }).rotateSession(requestWithCookie(null), { userId: "7" });
    await manager({ store: recording, ttlSeconds: 3600 }).rotateSession(requestWithCookie(null), {
      userId: "7",
    });
    expect(seen).toEqual([undefined, { ttlSeconds: 3600 }]);
  });

  it("rotates without a presented session under an absolute cap", async () => {
    const sessions = manager({
      slidingExpiration: { maxLifetimeSeconds: 5400 },
      ttlSeconds: 3600,
    });
    const created = await sessions.rotateSession(requestWithCookie(null), { userId: "7" }),
      pair = cookiePair(created.setCookie);
    expect(created.session.id).toMatch(/^[0-9]+\./u);
    await expect(sessions.readSession(requestWithCookie(pair))).resolves.toEqual(created.session);
  });

  it("keeps the declared ttl when rotating a presented session without a cap", async () => {
    const sessions = manager({ ttlSeconds: 3600 }),
      { setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie),
      rotated = await sessions.rotateSession(requestWithCookie(pair), { userId: "8" }),
      rotatedPair = cookiePair(rotated.setCookie);
    expect(rotated.setCookie).toContain("Max-Age=3600");
    await expect(sessions.readSession(requestWithCookie(rotatedPair))).resolves.toEqual(
      rotated.session,
    );
  });

  it("keeps the session when rotation reproduces the presented id", async () => {
    const sessions = manager({
        slidingExpiration: { maxLifetimeSeconds: 5400 },
        ttlSeconds: 3600,
      }),
      { session, setCookie } = await sessions.createSession({ userId: "7" }),
      uuid = session.id.slice(session.id.indexOf(".") + 1),
      randomUUID = vi
        .spyOn(crypto, "randomUUID")
        .mockReturnValue(uuid as `${string}-${string}-${string}-${string}-${string}`);
    try {
      const rotated = await sessions.rotateSession(requestWithCookie(cookiePair(setCookie)), {
        userId: "8",
      });
      expect(rotated.session.id).toBe(session.id);
      const pair = cookiePair(rotated.setCookie);
      await expect(sessions.readSession(requestWithCookie(pair))).resolves.toEqual({
        data: { userId: "8" },
        id: session.id,
      });
    } finally {
      randomUUID.mockRestore();
    }
  });
});
