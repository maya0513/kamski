import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  createMemorySessionStore,
  createSessionManager,
  endpoint,
  json,
  route,
  v,
  type Endpoint,
  type RouteEntry,
  type SessionManager,
} from "../src/index.ts";

interface Data {
  userId: string;
}

function manager(): SessionManager<Data> {
  return createSessionManager<Data>({
    secret: "test-secret",
    store: createMemorySessionStore<Data>(),
  });
}

function cookiePair(setCookie: string): string {
  return setCookie.slice(0, setCookie.indexOf(";"));
}

function requestWithCookie(pair: string): Request {
  return new Request("http://localhost/", { headers: { cookie: pair } });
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

describe("destroySessionById", () => {
  it("destroys a session by id and returns the clearing cookie", async () => {
    const sessions = manager(),
      { session, setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie),
      { setCookie: expired } = await sessions.destroySessionById(session.id);
    expect(expired).toContain("kamski_session=;");
    expect(expired).toContain("Max-Age=0");
    await expect(sessions.readSession(requestWithCookie(pair))).resolves.toBeNull();
  });
});

describe("the session context resolved by sessionRequirement", () => {
  it("destroy() drops the session, idempotently", async () => {
    const sessions = manager(),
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
  });
});

describe("destroying the session from an endpoint handler", () => {
  it("attaches the clearing cookie to a plain-value response", async () => {
    const sessions = manager(),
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
  });

  it("attaches the clearing cookie to a directly returned Response, once", async () => {
    const sessions = manager(),
      { setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie),
      dispatch = createDispatcher(
        [
          entryOf(
            logoutEndpoint(sessions, async (destroy) => {
              await destroy();
              await destroy();
              return json(200, { ok: true });
            }),
          ),
        ],
        null,
      ),
      response = await dispatch(postLogout(pair));
    expect(response.status).toBe(200);
    const cleared = response.headers.getSetCookie();
    expect(cleared).toHaveLength(2);
    expect(cleared.filter((value) => value.includes("kamski_session=;"))).toHaveLength(1);
    expect(cleared.filter((value) => value.includes("kamski_csrf=;"))).toHaveLength(1);
    for (const value of cleared) {
      expect(value).toContain("Max-Age=0");
    }
  });

  it("attaches the clearing cookie even when the handler then throws", async () => {
    const sessions = manager(),
      { setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie),
      dispatch = createDispatcher(
        [
          entryOf(
            logoutEndpoint(sessions, async (destroy) => {
              await destroy();
              throw new Error("boom");
            }),
          ),
        ],
        null,
      ),
      response = await dispatch(postLogout(pair));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "internal_error" });
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    await expect(sessions.readSession(requestWithCookie(pair))).resolves.toBeNull();
  });

  it("sets no cookie when the handler keeps the session", async () => {
    const sessions = manager(),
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
  });
});
