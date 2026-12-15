import { describe, expect, it } from "vite-plus/test";
import { createMemorySessionStore } from "@kamski-js/stores";
import {
  createSessionManager,
  type SessionManager,
  type SessionVersionOptions,
} from "../src/index.ts";
import { cookiePair, requestWithCookie } from "./session-helpers.ts";

interface Data {
  role: string;
  userId: string;
  version: number;
}

const SECRET = "session-version-secret-that-is-long-enough";

function versionedManager(args: { current: number; refreshed: Data | null; ttlSeconds?: number }): {
  manager: SessionManager<Data>;
  calls: string[];
} {
  const calls: string[] = [];
  const version: SessionVersionOptions<Data> = {
    current: async () => {
      calls.push("current");
      return args.current;
    },
    of: (data) => data.version,
    refresh: async () => {
      calls.push("refresh");
      return args.refreshed;
    },
  };
  return {
    calls,
    manager: createSessionManager<Data>({
      secret: SECRET,
      store: createMemorySessionStore<Data>(),
      ...(args.ttlSeconds === undefined ? {} : { ttlSeconds: args.ttlSeconds }),
      version,
    }),
  };
}

describe("session version revalidation", () => {
  it("serves a current session without refreshing", async () => {
    const { calls, manager } = versionedManager({ current: 2, refreshed: null });
    const { setCookie } = await manager.createSession({
      role: "member",
      userId: "u-1",
      version: 2,
    });
    const session = await manager.readSession(requestWithCookie(cookiePair(setCookie)));
    expect(session?.data).toEqual({ role: "member", userId: "u-1", version: 2 });
    expect(calls).toEqual(["current"]);
  });

  it("refreshes a stale session and stores the refreshed data", async () => {
    const { manager } = versionedManager({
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
    expect((await manager.readSession(request))?.data.role).toBe("viewer");
    expect((await manager.readSession(request))?.data).toEqual({
      role: "viewer",
      userId: "u-1",
      version: 2,
    });
  });

  it("refreshes a stale session without a ttl", async () => {
    const { manager } = versionedManager({
      current: 2,
      refreshed: { role: "viewer", userId: "u-1", version: 2 },
    });
    const { setCookie } = await manager.createSession({
      role: "member",
      userId: "u-1",
      version: 1,
    });
    const session = await manager.readSession(requestWithCookie(cookiePair(setCookie)));
    expect(session?.data.role).toBe("viewer");
  });

  it("deletes a stale session whose refresh answers null", async () => {
    const { manager } = versionedManager({ current: 2, refreshed: null });
    const { setCookie } = await manager.createSession({
      role: "member",
      userId: "u-1",
      version: 1,
    });
    const request = requestWithCookie(cookiePair(setCookie));
    expect(await manager.readSession(request)).toBeNull();
    expect(await manager.readSession(request)).toBeNull();
  });

  it("deletes a stale session whose refresh stays stale", async () => {
    const { manager } = versionedManager({
      current: 3,
      refreshed: { role: "viewer", userId: "u-1", version: 2 },
    });
    const { setCookie } = await manager.createSession({
      role: "member",
      userId: "u-1",
      version: 1,
    });
    const request = requestWithCookie(cookiePair(setCookie));
    expect(await manager.readSession(request)).toBeNull();
  });

  it("answers null when the session disappears during refresh", async () => {
    const store = createMemorySessionStore<Data>();
    let sessionId = "";
    const manager = createSessionManager<Data>({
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
    expect(await manager.readSession(request)).toBeNull();
  });

  it("rejects a version declaration without its functions", () => {
    expect(() =>
      createSessionManager<Data>({
        secret: SECRET,
        store: createMemorySessionStore<Data>(),
        version: { of: (data: Data) => data.version } as never,
      }),
    ).toThrow("session version must declare of, current, and refresh functions");
  });
});
