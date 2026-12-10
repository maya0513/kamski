import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  createSessionManager,
  endpoint,
  route,
  v,
  type Endpoint,
  type RouteEntry,
  type SessionManager,
  type SessionStore,
} from "../src/index.ts";
import { createSqliteSessionStore, type SqliteSessionStore } from "../src/sqlite/store.ts";

interface Data {
  userId: string;
}

interface TempStore {
  cleanup(): void;
  path: string;
  store: SqliteSessionStore<Data>;
}

function tempStore(): TempStore {
  const dir = mkdtempSync(join(tmpdir(), "kamski-sqlite-")),
    path = join(dir, "sessions.db"),
    store = createSqliteSessionStore<Data>({ path });
  return {
    cleanup: (): void => {
      store.close();
      rmSync(dir, { force: true, recursive: true });
    },
    path,
    store,
  };
}

function managerWith(store: SessionStore<Data>): SessionManager<Data> {
  return createSessionManager<Data>({ secret: "test-secret", store });
}

function cookiePair(setCookie: string): string {
  return setCookie.slice(0, setCookie.indexOf(";"));
}

function requestWithCookie(pair: string | null): Request {
  return new Request("http://localhost/", pair === null ? {} : { headers: { cookie: pair } });
}

function entryOf(ep: Endpoint): RouteEntry {
  return route({
    auth: ep.access.kind,
    endpoint: ep,
    method: ep.method,
    path: ep.path,
    segments: ep.segments,
  });
}

function logoutEndpoint(
  sessions: SessionManager<Data>,
  handler: (destroy: () => Promise<void>) => Promise<{ ok: boolean } | Response>,
): Endpoint {
  return endpoint(
    {
      auth: { requires: [sessions.sessionRequirement()] },
      method: "POST",
      output: v.object({ ok: v.boolean() }),
      path: "/logout",
    },
    async (_input, _ctx, [session]) => handler(async () => session.destroy()),
  );
}

function postLogout(pair: string): Request {
  return new Request("http://localhost/logout", {
    headers: { cookie: pair },
    method: "POST",
  });
}

describe("the session manager on the sqlite store", () => {
  it("creates a session and reads it back from the signed cookie", async () => {
    const temp = tempStore(),
      sessions = managerWith(temp.store),
      { session, setCookie } = await sessions.createSession({ userId: "7" }),
      request = requestWithCookie(cookiePair(setCookie));
    await expect(sessions.readSession(request)).resolves.toEqual(session);
    temp.cleanup();
  });

  it("returns null for a session held by another store", async () => {
    const first = tempStore(),
      second = tempStore(),
      sessions = managerWith(first.store),
      stranger = managerWith(second.store),
      { setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie);
    await expect(stranger.readSession(requestWithCookie(pair))).resolves.toBeNull();
    first.cleanup();
    second.cleanup();
  });

  it("updates and destroys sessions", async () => {
    const temp = tempStore(),
      sessions = managerWith(temp.store),
      { session, setCookie } = await sessions.createSession({ userId: "7" }),
      request = requestWithCookie(cookiePair(setCookie));
    await sessions.updateSession(session.id, { userId: "8" });
    await expect(sessions.readSession(request)).resolves.toEqual({
      data: { userId: "8" },
      id: session.id,
    });
    const { setCookie: expired } = await sessions.destroySession(request);
    expect(expired).toContain("kamski_session=;");
    expect(expired).toContain("Max-Age=0");
    await expect(sessions.readSession(request)).resolves.toBeNull();
    temp.cleanup();
  });

  it("keeps sessions across a restart of the store on the same file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-sqlite-"));
    try {
      const path = join(dir, "sessions.db"),
        firstStore = createSqliteSessionStore<Data>({ path }),
        first = managerWith(firstStore),
        { session, setCookie } = await first.createSession({ userId: "7" }),
        pair = cookiePair(setCookie);
      firstStore.close();
      const secondStore = createSqliteSessionStore<Data>({ path }),
        second = managerWith(secondStore);
      await expect(second.readSession(requestWithCookie(pair))).resolves.toEqual(session);
      secondStore.close();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("checks the csrf token against the session resolved from the store", async () => {
    const temp = tempStore(),
      sessions = managerWith(temp.store),
      sessionReq = sessions.sessionRequirement(),
      req = sessions.csrfRequirement(sessionReq),
      { session, setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie);
    const noSession = await sessionReq.resolve(requestWithCookie(null), null, []);
    expect(noSession.ok).toBe(false);
    if (!noSession.ok) {
      expect(noSession.response.status).toBe(401);
    }
    const sessionResult = await sessionReq.resolve(requestWithCookie(pair), null, []);
    expect(sessionResult.ok).toBe(true);
    const deps = sessionResult.ok ? [sessionResult.value] : [];
    const noToken = await req.resolve(requestWithCookie(pair), null, deps);
    expect(noToken.ok).toBe(false);
    if (!noToken.ok) {
      expect(noToken.response.status).toBe(403);
      await expect(noToken.response.json()).resolves.toEqual({ error: "csrf_failed" });
    }
    const token = await sessions.issueCsrfToken(session.id),
      okResult = await req.resolve(
        new Request("http://localhost/", {
          headers: { cookie: pair, "x-csrf-token": token },
        }),
        null,
        deps,
      );
    expect(okResult).toEqual({ ok: true, value: true });
    temp.cleanup();
  });

  it("reads the session store once across a session and csrf chain", async () => {
    const temp = tempStore();
    let reads = 0;
    const counting: SessionStore<Data> = {
        delete: async (id: string): Promise<void> => temp.store.delete(id),
        get: async (id: string): Promise<Data | undefined> => {
          reads += 1;
          return temp.store.get(id);
        },
        set: async (id: string, data: Data, options): Promise<void> =>
          temp.store.set(id, data, options),
      },
      sessions = createSessionManager<Data>({ secret: "test-secret", store: counting }),
      sessionReq = sessions.sessionRequirement(),
      csrfReq = sessions.csrfRequirement(sessionReq),
      { session, setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie),
      token = await sessions.issueCsrfToken(session.id),
      ep = endpoint(
        {
          auth: { requires: [sessionReq, csrfReq] },
          method: "POST",
          output: v.object({ userId: v.string() }),
          path: "/chain",
        },
        async (_input, _ctx, [found]): Promise<{ userId: string }> => ({
          userId: found.data.userId,
        }),
      ),
      dispatch = createDispatcher([entryOf(ep)], null),
      response = await dispatch(
        new Request("http://localhost/chain", {
          headers: { cookie: pair, "x-csrf-token": token },
          method: "POST",
        }),
      );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ userId: "7" });
    expect(reads).toBe(1);
    temp.cleanup();
  });
});

describe("destroying sessions on the sqlite store", () => {
  it("destroySessionById destroys the stored session", async () => {
    const temp = tempStore(),
      sessions = managerWith(temp.store),
      { session, setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie),
      { setCookie: expired } = await sessions.destroySessionById(session.id);
    expect(expired).toContain("kamski_session=;");
    expect(expired).toContain("Max-Age=0");
    await expect(sessions.readSession(requestWithCookie(pair))).resolves.toBeNull();
    temp.cleanup();
  });

  it("SessionContext.destroy() drops the stored session, idempotently", async () => {
    const temp = tempStore(),
      sessions = managerWith(temp.store),
      req = sessions.sessionRequirement(),
      { session, setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie),
      result = await req.resolve(requestWithCookie(pair), null, []);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.id).toBe(session.id);
      expect(result.value.data).toEqual({ userId: "7" });
      await result.value.destroy();
      await result.value.destroy();
    }
    await expect(sessions.readSession(requestWithCookie(pair))).resolves.toBeNull();
    temp.cleanup();
  });

  it("attaches the clearing cookie when a handler destroys the stored session", async () => {
    const temp = tempStore(),
      sessions = managerWith(temp.store),
      { setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie),
      dispatch = createDispatcher(
        [
          entryOf(
            logoutEndpoint(sessions, async (destroy) => {
              await destroy();
              return { ok: true };
            }),
          ),
        ],
        null,
      ),
      response = await dispatch(postLogout(pair));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ ok: true });
    expect(response.headers.get("set-cookie")).toContain("kamski_session=;");
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    await expect(sessions.readSession(requestWithCookie(pair))).resolves.toBeNull();
    temp.cleanup();
  });

  it("sets no cookie when the handler keeps the stored session", async () => {
    const temp = tempStore(),
      sessions = managerWith(temp.store),
      { setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie),
      dispatch = createDispatcher(
        [entryOf(logoutEndpoint(sessions, async () => ({ ok: true })))],
        null,
      ),
      response = await dispatch(postLogout(pair));
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    await expect(sessions.readSession(requestWithCookie(pair))).resolves.not.toBeNull();
    temp.cleanup();
  });
});
