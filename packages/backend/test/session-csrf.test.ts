import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  createMemorySessionStore,
  createSessionManager,
  endpoint,
  route,
  v,
  type SessionManager,
  type SessionStore,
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

function requestWithCookie(pair: string | null): Request {
  return new Request("http://localhost/", pair === null ? {} : { headers: { cookie: pair } });
}

describe("the csrf requirement", () => {
  it("csrfRequirement depends on the session requirement and checks the token against its session", async () => {
    const sessions = manager(),
      sessionReq = sessions.sessionRequirement(),
      req = sessions.csrfRequirement(sessionReq),
      { session, setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie);
    expect(req.name).toBe("csrf");
    expect(req.dependsOn).toEqual([sessionReq]);
    const noSession = await sessionReq.resolve(requestWithCookie(null), null, []);
    expect(noSession.ok).toBe(false);
    if (!noSession.ok) {
      expect(noSession.response.status).toBe(401);
      await expect(noSession.response.json()).resolves.toEqual({ error: "unauthorized" });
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
    const wrongToken = await req.resolve(
      new Request("http://localhost/", {
        headers: { cookie: pair, "x-csrf-token": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" },
      }),
      null,
      deps,
    );
    expect(wrongToken.ok).toBe(false);
    const badResults = await Promise.all(
      ["short", "x".repeat(100)].map(async (bad) =>
        req.resolve(
          new Request("http://localhost/", {
            headers: { cookie: pair, "x-csrf-token": bad },
          }),
          null,
          deps,
        ),
      ),
    );
    for (const result of badResults) {
      expect(result.ok).toBe(false);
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
  });

  it("reads the session store once across a session and csrf chain", async () => {
    let reads = 0;
    const inner = createMemorySessionStore<Data>(),
      counting: SessionStore<Data> = {
        delete: async (id: string): Promise<void> => inner.delete(id),
        get: async (id: string): Promise<Data | undefined> => {
          reads += 1;
          return inner.get(id);
        },
        set: async (id: string, data: Data, options): Promise<void> => inner.set(id, data, options),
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
      handler = createDispatcher(
        [
          route({
            auth: ep.access.kind,
            endpoint: ep,
            method: ep.method,
            path: ep.path,
            segments: ep.segments,
          }),
        ],
        null,
      );
    const response = await handler(
      new Request("http://localhost/chain", {
        headers: { cookie: pair, "x-csrf-token": token },
        method: "POST",
      }),
    );
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ userId: "7" });
    expect(reads).toBe(1);
  });
});
