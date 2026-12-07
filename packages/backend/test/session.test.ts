import { describe, expect, it } from "vite-plus/test";
import {
  createMemorySessionStore,
  createSessionManager,
  parseCookies,
  type SessionManager,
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

/** Set-Cookie の値から、リクエストに載せる Cookie ヘッダの断片を取り出す。 */
function cookiePair(setCookie: string): string {
  return setCookie.slice(0, setCookie.indexOf(";"));
}

function requestWithCookie(pair: string | null): Request {
  return new Request("http://localhost/", pair === null ? {} : { headers: { cookie: pair } });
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
    // 署名は正しいが保存側にない id は、セッションとして扱わない。
    await expect(stranger.readSession(requestWithCookie(pair))).resolves.toBeNull();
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
    // Cookie がなくても失効用の応答は返る（保存側には触れない）。
    await expect(sessions.destroySession(requestWithCookie(null))).resolves.toEqual({
      setCookie: expired,
    });
  });
});

describe("session requirements", () => {
  it("sessionRequirement resolves the session or answers 401", async () => {
    const sessions = manager(),
      req = sessions.sessionRequirement(),
      { setCookie } = await sessions.createSession({ userId: "7" });
    expect(req.name).toBe("session");
    const ok = await req.resolve(requestWithCookie(cookiePair(setCookie)), null);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.data).toEqual({ userId: "7" });
    }
    const denied = await req.resolve(requestWithCookie(null), null);
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.response.status).toBe(401);
      await expect(denied.response.json()).resolves.toEqual({ error: "unauthorized" });
    }
  });

  it("csrfRequirement requires a session and a matching token", async () => {
    const sessions = manager(),
      req = sessions.csrfRequirement(),
      { session, setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie);
    expect(req.name).toBe("csrf");
    const noSession = await req.resolve(requestWithCookie(null), null);
    expect(noSession.ok).toBe(false);
    if (!noSession.ok) {
      expect(noSession.response.status).toBe(401);
    }
    const noToken = await req.resolve(requestWithCookie(pair), null);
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
    );
    expect(wrongToken.ok).toBe(false);
    // 長さの違うトークンも同じく落とす（短い側・長い側の両方）。
    const badResults = await Promise.all(
      ["short", "x".repeat(100)].map(async (bad) =>
        req.resolve(
          new Request("http://localhost/", {
            headers: { cookie: pair, "x-csrf-token": bad },
          }),
          null,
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
      );
    expect(okResult).toEqual({ ok: true, value: true });
  });

  it("issues distinct CSRF tokens per session", async () => {
    const sessions = manager(),
      a = await sessions.issueCsrfToken("id-a"),
      b = await sessions.issueCsrfToken("id-b");
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/u);
  });

  it("keeps verifying after the sign cache overflows and is cleared", async () => {
    const sessions = manager(),
      { session, setCookie } = await sessions.createSession({ userId: "7" }),
      pair = cookiePair(setCookie),
      token = await sessions.issueCsrfToken(session.id);
    // 署名キャッシュの上限（1024件）を超えるだけの別ペイロードを
    // 署名し、キャッシュの全消去を踏ませる。値は決定的なので、
    // 消去後も同じトークンが再計算で一致しなければならない。
    const pending: Promise<string>[] = [];
    for (let i = 0; i < 1100; i += 1) {
      pending.push(sessions.issueCsrfToken(`dummy-${i}`));
    }
    await Promise.all(pending);
    const req = sessions.csrfRequirement(),
      okResult = await req.resolve(
        new Request("http://localhost/", {
          headers: { cookie: pair, "x-csrf-token": token },
        }),
        null,
      );
    expect(okResult).toEqual({ ok: true, value: true });
    await expect(sessions.readSession(requestWithCookie(pair))).resolves.toEqual({
      data: { userId: "7" },
      id: session.id,
    });
  });
});
