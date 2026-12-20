import { describe, expect, it } from "vite-plus/test";
import { createMemorySessionStore } from "@kamski-js/stores";
import { createSessionManager, type SessionManager } from "./index.ts";
import { cookiePair, requestWithCookie } from "./session.test-helpers.ts";

interface Data {
  role: string;
  userId: string;
  version: number;
}

const SECRET = "session-version-secret-that-is-long-enough";

interface Ctx {
  currentVersion: number;
  refreshed: Data | null;
}

function versionedManager(args: { current: number; refreshed: Data | null; ttlSeconds?: number }): {
  manager: SessionManager<Data, Ctx, true>;
  ctx: Ctx;
  calls: string[];
} {
  const calls: string[] = [],
    ctx: Ctx = { currentVersion: args.current, refreshed: args.refreshed };
  return {
    calls,
    ctx,
    manager: createSessionManager<Data, Ctx>({
      secret: SECRET,
      store: createMemorySessionStore<Data>(),
      ...(args.ttlSeconds === undefined ? {} : { ttlSeconds: args.ttlSeconds }),
      version: {
        current: async (_data, readCtx) => {
          calls.push("current");
          return readCtx.currentVersion;
        },
        of: (data) => data.version,
        refresh: async (_data, readCtx) => {
          calls.push("refresh");
          return readCtx.refreshed;
        },
      },
    }),
  };
}

describe("session version revalidation", () => {
  it("serves a current session without refreshing", async () => {
    const { calls, ctx, manager } = versionedManager({ current: 2, refreshed: null });
    const { setCookie } = await manager.createSession({
      role: "member",
      userId: "u-1",
      version: 2,
    });
    const session = await manager.readSession(requestWithCookie(cookiePair(setCookie)), ctx);
    expect(session?.data).toEqual({ role: "member", userId: "u-1", version: 2 });
    expect(calls).toEqual(["current"]);
  });

  it("refreshes a stale session and stores the refreshed data", async () => {
    const { ctx, manager } = versionedManager({
      current: 2,
      refreshed: { role: "viewer", userId: "u-1", version: 2 },
      ttlSeconds: 3600,
    });
    const { setCookie } = await manager.createSession({
      role: "member",
      userId: "u-1",
      version: 1,
    });
    const request = requestWithCookie(cookiePair(setCookie));
    expect((await manager.readSession(request, ctx))?.data.role).toBe("viewer");
    expect((await manager.readSession(request, ctx))?.data).toEqual({
      role: "viewer",
      userId: "u-1",
      version: 2,
    });
  });

  it("refreshes a stale session without a ttl", async () => {
    const { ctx, manager } = versionedManager({
      current: 2,
      refreshed: { role: "viewer", userId: "u-1", version: 2 },
    });
    const { setCookie } = await manager.createSession({
      role: "member",
      userId: "u-1",
      version: 1,
    });
    const session = await manager.readSession(requestWithCookie(cookiePair(setCookie)), ctx);
    expect(session?.data.role).toBe("viewer");
  });

  it("deletes a stale session whose refresh answers null", async () => {
    const { ctx, manager } = versionedManager({ current: 2, refreshed: null });
    const { setCookie } = await manager.createSession({
      role: "member",
      userId: "u-1",
      version: 1,
    });
    const request = requestWithCookie(cookiePair(setCookie));
    expect(await manager.readSession(request, ctx)).toBeNull();
    expect(await manager.readSession(request, ctx)).toBeNull();
  });

  it("deletes a stale session whose refresh stays stale", async () => {
    const { ctx, manager } = versionedManager({
      current: 3,
      refreshed: { role: "viewer", userId: "u-1", version: 2 },
    });
    const { setCookie } = await manager.createSession({
      role: "member",
      userId: "u-1",
      version: 1,
    });
    const request = requestWithCookie(cookiePair(setCookie));
    expect(await manager.readSession(request, ctx)).toBeNull();
  });

  it("answers null when the session disappears during refresh", async () => {
    const store = createMemorySessionStore<Data>();
    let sessionId = "";
    const manager = createSessionManager<Data, Ctx>({
      secret: SECRET,
      store,
      version: {
        current: async () => 2,
        of: (data) => data.version,
        refresh: async () => {
          await store.delete(sessionId);
          return { role: "viewer", userId: "u-1", version: 2 };
        },
      },
    });
    const { session, setCookie } = await manager.createSession({
      role: "member",
      userId: "u-1",
      version: 1,
    });
    sessionId = session.id;
    const request = requestWithCookie(cookiePair(setCookie));
    expect(await manager.readSession(request, { currentVersion: 2, refreshed: null })).toBeNull();
  });

  it("reads the current version from the ctx of each read", async () => {
    const { manager } = versionedManager({ current: 1, refreshed: null });
    const { setCookie } = await manager.createSession({
      role: "member",
      userId: "u-1",
      version: 1,
    });
    const request = requestWithCookie(cookiePair(setCookie));
    expect(
      (await manager.readSession(request, { currentVersion: 1, refreshed: null }))?.data.version,
    ).toBe(1);
    expect(await manager.readSession(request, { currentVersion: 2, refreshed: null })).toBeNull();
  });
});

describe("session version ctx contract", () => {
  it("revokes a stale session lazily at read time when no refresh is declared", async () => {
    const manager = createSessionManager<Data, Ctx>({
      secret: SECRET,
      store: createMemorySessionStore<Data>(),
      version: {
        current: async (_data, ctx) => ctx.currentVersion,
        of: (data) => data.version,
      },
    });
    const { setCookie } = await manager.createSession({
      role: "member",
      userId: "u-1",
      version: 1,
    });
    const request = requestWithCookie(cookiePair(setCookie));
    expect(
      (await manager.readSession(request, { currentVersion: 1, refreshed: null }))?.data.version,
    ).toBe(1);
    expect(await manager.readSession(request, { currentVersion: 2, refreshed: null })).toBeNull();
    expect(await manager.readSession(request, { currentVersion: 1, refreshed: null })).toBeNull();
  });

  it("refuses a ctx-less read instead of skipping the version check", async () => {
    const { ctx, manager } = versionedManager({ current: 1, refreshed: null });
    const { setCookie } = await manager.createSession({
      role: "member",
      userId: "u-1",
      version: 1,
    });
    const request = requestWithCookie(cookiePair(setCookie)),
      ctxLess = manager as SessionManager<Data, Ctx>;
    await expect(ctxLess.readSession(request)).rejects.toThrow(
      "session version check requires the app ctx",
    );
    await expect(ctxLess.requireSession(request, "/login")).rejects.toThrow(
      "session version check requires the app ctx",
    );
    const guard = await manager.requireSession(request, ctx, "/login");
    expect(guard.ok).toBe(true);
  });

  it("rejects a version declaration without its functions", () => {
    expect(() =>
      createSessionManager<Data>({
        secret: SECRET,
        store: createMemorySessionStore<Data>(),
        version: { of: (data: Data) => data.version } as never,
      }),
    ).toThrow(
      "session version must declare of and current functions, and refresh as a function when declared",
    );
    expect(() =>
      createSessionManager<Data>({
        secret: SECRET,
        store: createMemorySessionStore<Data>(),
        version: {
          current: async () => 1,
          of: (data: Data) => data.version,
          refresh: "later",
        } as never,
      }),
    ).toThrow(
      "session version must declare of and current functions, and refresh as a function when declared",
    );
  });
  it("passes the dispatch ctx through the session requirement", async () => {
    const { manager } = versionedManager({ current: 1, refreshed: null });
    const { setCookie } = await manager.createSession({
      role: "member",
      userId: "u-1",
      version: 1,
    });
    const request = requestWithCookie(cookiePair(setCookie)),
      requirement = manager.sessionRequirement();
    await expect(
      requirement.resolve(request, { currentVersion: 1, refreshed: null }, []),
    ).resolves.toMatchObject({ ok: true });
    await expect(
      requirement.resolve(request, { currentVersion: 2, refreshed: null }, []),
    ).resolves.toMatchObject({ ok: false });
  });
});
