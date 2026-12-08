import { createHmac } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import {
  createDispatcher,
  createMemorySessionStore,
  createSessionManager,
  endpoint,
  parseCookies,
  route,
  v,
  type SessionManager,
  type SessionStore,
} from "../src/index.ts";

interface Data {
  userId: string;
}

function manager(overrides?: { ttlSeconds?: number; secure?: boolean }): SessionManager<Data> {
  return createSessionManager<Data>({
    secret: "test-secret",
    store: createMemorySessionStore<Data>(),
    ...overrides,
  });
}

function cookiePair(setCookie: string): string {
  return setCookie.slice(0, setCookie.indexOf(";"));
}

function requestWithCookie(pair: string | null): Request {
  return new Request("http://localhost/", pair === null ? {} : { headers: { cookie: pair } });
}

function gatedStore(): {
  store: SessionStore<Data>;
  close(): void;
  open(): void;
} {
  const inner = createMemorySessionStore<Data>();
  let gate: Promise<void> = Promise.resolve(),
    release: (() => void) | undefined;
  return {
    close: (): void => {
      gate = new Promise<void>((resolvePromise) => {
        release = resolvePromise;
      });
    },
    open: (): void => {
      release?.();
    },
    store: {
      delete: async (id: string): Promise<void> => {
        await gate;
        await inner.delete(id);
      },
      get: async (id: string): Promise<Data | undefined> => inner.get(id),
      set: async (id: string, data: Data): Promise<void> => {
        await gate;
        await inner.set(id, data);
      },
    },
  };
}

async function tick(): Promise<void> {
  return new Promise<void>((resolvePromise) => {
    setTimeout(resolvePromise, 20);
  });
}

describe("createMemorySessionStore", () => {
  it("stores, reads, and deletes values", async () => {
    const store = createMemorySessionStore<Data>();
    await expect(store.get("a")).resolves.toBeUndefined();
    await store.set("a", { userId: "7" });
    await expect(store.get("a")).resolves.toEqual({ userId: "7" });
    await store.delete("a");
    await expect(store.get("a")).resolves.toBeUndefined();
  });
});

describe("parseCookies", () => {
  it("parses pairs, trims spaces, and skips malformed fragments", () => {
    const request = new Request("http://localhost/", {
      headers: { cookie: "a=1; broken; =noname; b = two ; c=x=y" },
    });
    expect(parseCookies(request)).toEqual(
      new Map([
        ["a", "1"],
        ["b", "two"],
        ["c", "x=y"],
      ]),
    );
  });

  it("returns an empty map without a cookie header", () => {
    expect(parseCookies(new Request("http://localhost/"))).toEqual(new Map());
  });
});

describe("createSessionManager", () => {
  it("rejects an empty secret", () => {
    expect(() =>
      createSessionManager<Data>({ secret: "", store: createMemorySessionStore<Data>() }),
    ).toThrow("session secret must not be empty");
  });

  it("creates a session and reads it back from the signed cookie", async () => {
    const sessions = manager(),
      { session, setCookie } = await sessions.createSession({ userId: "7" });
    expect(setCookie).toContain("kamski_session=");
    expect(setCookie).toContain("Path=/");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).not.toContain("Max-Age");
    expect(setCookie).not.toContain("Secure");
    const request = requestWithCookie(cookiePair(setCookie));
    await expect(sessions.readSession(request)).resolves.toEqual(session);
  });

  it("adds Max-Age and Secure when configured", async () => {
    const sessions = manager({ secure: true, ttlSeconds: 3600 }),
      { setCookie } = await sessions.createSession({ userId: "7" });
    expect(setCookie).toContain("Max-Age=3600");
    expect(setCookie).toContain("Secure");
  });

  it("honors a custom cookie name", async () => {
    const sessions = createSessionManager<Data>({
      cookieName: "my_session",
      secret: "s",
      store: createMemorySessionStore<Data>(),
    });
    const { session, setCookie } = await sessions.createSession({ userId: "1" });
    expect(setCookie).toContain("my_session=");
    const request = requestWithCookie(cookiePair(setCookie));
    await expect(sessions.readSession(request)).resolves.toEqual(session);
  });

  it("returns null for missing, malformed, forged, and unknown sessions", async () => {
    const sessions = manager(),
      { setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie);
    await expect(sessions.readSession(requestWithCookie(null))).resolves.toBeNull();
    await expect(sessions.readSession(requestWithCookie("other=abc"))).resolves.toBeNull();
    await expect(
      sessions.readSession(requestWithCookie("kamski_session=unsignedvalue")),
    ).resolves.toBeNull();
    await expect(
      sessions.readSession(requestWithCookie("kamski_session=someid.short")),
    ).resolves.toBeNull();
    const forged = `${pair.slice(0, -2)}xx`;
    await expect(sessions.readSession(requestWithCookie(forged))).resolves.toBeNull();
    const stranger = createSessionManager<Data>({
      secret: "test-secret",
      store: createMemorySessionStore<Data>(),
    });
    await expect(stranger.readSession(requestWithCookie(pair))).resolves.toBeNull();
  });

  it("rejects a signature that is one character short of the valid one", async () => {
    const sessions = manager(),
      { setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie),
      truncated = pair.slice(0, -1);
    await expect(sessions.readSession(requestWithCookie(truncated))).resolves.toBeNull();
  });

  it("reads a session stored under a one-character id from a hand-signed cookie", async () => {
    const store = createMemorySessionStore<Data>();
    await store.set("a", { userId: "9" });
    const sessions = createSessionManager<Data>({ secret: "test-secret", store }),
      signature = createHmac("sha256", "test-secret").update("a").digest("base64url");
    await expect(
      sessions.readSession(requestWithCookie(`kamski_session=a.${signature}`)),
    ).resolves.toEqual({ data: { userId: "9" }, id: "a" });
  });

  it("updates and destroys sessions", async () => {
    const sessions = manager(),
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
    const cleared = await sessions.destroySession(requestWithCookie(null));
    expect(cleared.setCookie).toBe(expired);
    expect(cleared.csrfSetCookie).toContain("kamski_csrf=;");
    expect(cleared.csrfSetCookie).toContain("Max-Age=0");
  });

  it("does not settle createSession until the store write settles", async () => {
    const gated = gatedStore(),
      sessions = createSessionManager<Data>({ secret: "test-secret", store: gated.store });
    gated.close();
    let settled = false;
    const pending = sessions.createSession({ userId: "7" }).then(() => {
      settled = true;
    });
    await tick();
    expect(settled).toBe(false);
    gated.open();
    await pending;
    expect(settled).toBe(true);
  });

  it("does not settle updateSession or destroySession until the store settles", async () => {
    const gated = gatedStore(),
      sessions = createSessionManager<Data>({ secret: "test-secret", store: gated.store }),
      { session, setCookie } = await sessions.createSession({ userId: "7" }),
      request = requestWithCookie(cookiePair(setCookie));
    gated.close();
    let updateSettled = false;
    const updating = sessions.updateSession(session.id, { userId: "8" }).then(() => {
      updateSettled = true;
    });
    await tick();
    expect(updateSettled).toBe(false);
    gated.open();
    await updating;
    await expect(sessions.readSession(request)).resolves.toEqual({
      data: { userId: "8" },
      id: session.id,
    });
    gated.close();
    let destroySettled = false;
    const destroying = sessions.destroySession(request).then(() => {
      destroySettled = true;
    });
    await tick();
    expect(destroySettled).toBe(false);
    gated.open();
    await destroying;
    await expect(sessions.readSession(request)).resolves.toBeNull();
  });
});

describe("session requirements", () => {
  it("sessionRequirement resolves the session or answers 401", async () => {
    const sessions = manager(),
      req = sessions.sessionRequirement(),
      { setCookie } = await sessions.createSession({ userId: "7" });
    expect(req.name).toBe("session");
    const ok = await req.resolve(requestWithCookie(cookiePair(setCookie)), null, []);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.data).toEqual({ userId: "7" });
    }
    const denied = await req.resolve(requestWithCookie(null), null, []);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.response.status).toBe(401);
      await expect(denied.response.json()).resolves.toEqual({ error: "unauthorized" });
    }
  });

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
        set: async (id: string, data: Data): Promise<void> => inner.set(id, data),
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

  it("issues distinct CSRF tokens per session", async () => {
    const sessions = manager(),
      a = await sessions.issueCsrfToken("id-a"),
      b = await sessions.issueCsrfToken("id-b");
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/u);
  });

  it("issues CSRF tokens as the base64url HMAC of the signed payload", async () => {
    const sessions = manager(),
      token = await sessions.issueCsrfToken("session-0"),
      expected = createHmac("sha256", "test-secret").update("csrf:session-0").digest("base64url");
    expect(token).toBe(expected);
  });

  it("keeps verifying after the sign cache overflows and is cleared", async () => {
    const sessions = manager(),
      { session, setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie),
      token = await sessions.issueCsrfToken(session.id);
    const pending: Promise<string>[] = [];
    for (let i = 0; i < 1100; i += 1) {
      pending.push(sessions.issueCsrfToken(`dummy-${i}`));
    }
    await Promise.all(pending);
    const sessionReq = sessions.sessionRequirement(),
      req = sessions.csrfRequirement(sessionReq),
      sessionResult = await sessionReq.resolve(requestWithCookie(pair), null, []),
      deps = sessionResult.ok ? [sessionResult.value] : [],
      okResult = await req.resolve(
        new Request("http://localhost/", {
          headers: { cookie: pair, "x-csrf-token": token },
        }),
        null,
        deps,
      );
    expect(okResult).toEqual({ ok: true, value: true });
    await expect(sessions.readSession(requestWithCookie(pair))).resolves.toEqual({
      data: { userId: "7" },
      id: session.id,
    });
  });
});

describe("the CSRF cookie issued with a session", () => {
  it("carries the session's CSRF token in a JS-readable cookie", async () => {
    const sessions = manager({ ttlSeconds: 600 }),
      { csrfSetCookie, session } = await sessions.createSession({ userId: "7" }),
      token = await sessions.issueCsrfToken(session.id);
    expect(csrfSetCookie.startsWith(`kamski_csrf=${token};`)).toBe(true);
    expect(csrfSetCookie).toContain("Path=/");
    expect(csrfSetCookie).toContain("SameSite=Lax");
    expect(csrfSetCookie).toContain("Max-Age=600");
    expect(csrfSetCookie).not.toContain("HttpOnly");
    expect(csrfSetCookie).not.toContain("Secure");
  });

  it("marks the CSRF cookie Secure with the secure option, like the session cookie", async () => {
    const sessions = manager({ secure: true }),
      { csrfSetCookie, setCookie } = await sessions.createSession({ userId: "7" });
    expect(csrfSetCookie).toContain("Secure");
    expect(setCookie).toContain("Secure");
  });

  it("uses a custom csrfCookieName when one is configured", async () => {
    const sessions = createSessionManager<Data>({
      csrfCookieName: "app_csrf",
      secret: "test-secret",
      store: createMemorySessionStore<Data>(),
    });
    const { csrfSetCookie, session } = await sessions.createSession({ userId: "7" }),
      token = await sessions.issueCsrfToken(session.id);
    expect(csrfSetCookie.startsWith(`app_csrf=${token};`)).toBe(true);
    const { csrfSetCookie: cleared } = await sessions.destroySessionById(session.id);
    expect(cleared.startsWith("app_csrf=;")).toBe(true);
  });

  it("is cleared when the session is destroyed by id", async () => {
    const sessions = manager(),
      { session } = await sessions.createSession({ userId: "7" }),
      { csrfSetCookie } = await sessions.destroySessionById(session.id);
    expect(csrfSetCookie).toContain("kamski_csrf=;");
    expect(csrfSetCookie).toContain("Max-Age=0");
    expect(csrfSetCookie).not.toContain("HttpOnly");
  });
});
