import { describe, expect, it } from "vite-plus/test";
import { createMemorySessionStore } from "@kamski-js/stores";
import { createSessionManager } from "./index.ts";
import { timingSafeEqual } from "./session-cookies.ts";
import {
  cookiePair,
  manager,
  requestWithCookie,
  type SessionData,
} from "./session.test-helpers.ts";

const CURRENT = "c".repeat(48);
const PREVIOUS = "p".repeat(48);

async function csrfOutcome(
  sessions: ReturnType<typeof manager>,
  sessionValue: unknown,
  init: { headers: Record<string, string>; url?: string },
): Promise<boolean> {
  const sessionReq = sessions.sessionRequirement();
  const csrfReq = sessions.csrfRequirement(sessionReq);
  const request = new Request(init.url ?? "http://localhost/", {
    headers: init.headers,
    method: "POST",
  });
  const result = await csrfReq.resolve(request, null, [sessionValue]);
  return result.ok;
}

describe("origin authority fast path", () => {
  it("rejects origins whose authority only matches a crafted host header", async () => {
    const sessions = manager();
    const created = await sessions.createSession({ userId: "a" });
    const pair = cookiePair(created.setCookie);
    const token = await sessions.issueCsrfToken(created.session.id);
    const sessionReq = sessions.sessionRequirement();
    const session = await sessionReq.resolve(requestWithCookie(pair), null, []);
    expect(session.ok).toBe(true);
    if (!session.ok) {
      return;
    }
    const cases: { host: string; origin: string }[] = [
      { host: "ll", origin: "null" },
      { host: "example.com", origin: "://example.com" },
      { host: "ttp:", origin: "http://example.com" },
      { host: "example.com?x", origin: "http://example.com?x" },
      { host: "example.com#x", origin: "http://example.com#x" },
    ];
    const results = await Promise.all(
      cases.map(async ({ host, origin }) =>
        csrfOutcome(sessions, session.value, {
          headers: { cookie: pair, host, origin, "x-csrf-token": token },
        }),
      ),
    );
    expect(results).toEqual([false, false, false, false, false]);
  });

  it("falls back to URL parsing for case and host-header differences", async () => {
    const sessions = manager();
    const created = await sessions.createSession({ userId: "a" });
    const pair = cookiePair(created.setCookie);
    const token = await sessions.issueCsrfToken(created.session.id);
    const sessionReq = sessions.sessionRequirement();
    const session = await sessionReq.resolve(requestWithCookie(pair), null, []);
    expect(session.ok).toBe(true);
    if (!session.ok) {
      return;
    }
    const bare = await csrfOutcome(sessions, session.value, {
      headers: {
        cookie: pair,
        host: "localhost",
        origin: "http://localhost",
        "x-csrf-token": token,
      },
    });
    expect(bare).toBe(true);
    const upper = await csrfOutcome(sessions, session.value, {
      headers: {
        cookie: pair,
        host: "example.com",
        origin: "http://EXAMPLE.COM",
        "x-csrf-token": token,
      },
      url: "http://internal/",
    });
    expect(upper).toBe(true);
    const csrfReq = sessions.csrfRequirement(sessionReq);
    const broken = {
      headers: new Headers({ origin: "null", "x-csrf-token": token }),
      url: "not a url",
    } as Request;
    expect((await csrfReq.resolve(broken, null, [session.value])).ok).toBe(false);
  });
});

describe("session secret rotation boundaries", () => {
  it("accepts four previous secrets and a 32-byte previous secret", () => {
    const store = createMemorySessionStore<SessionData>();
    expect(() =>
      createSessionManager<SessionData>({
        previousSecrets: ["a".repeat(32), "b".repeat(40), "d".repeat(40), "e".repeat(40)],
        secret: CURRENT,
        store,
      }),
    ).not.toThrow();
  });

  it("rejects a non-string previous secret even when it coerces to 32 bytes", () => {
    const store = createMemorySessionStore<SessionData>();
    const coercible = { toString: () => "x".repeat(40) };
    expect(() =>
      createSessionManager<SessionData>({
        previousSecrets: [coercible as unknown as string],
        secret: CURRENT,
        store,
      }),
    ).toThrow("each previous secret must be at least 32 bytes");
  });

  it("rejects invalid signatures and CSRF tokens when previous secrets exist", async () => {
    const store = createMemorySessionStore<SessionData>();
    const sessions = createSessionManager<SessionData>({
      previousSecrets: [PREVIOUS],
      secret: CURRENT,
      store,
    });
    const created = await sessions.createSession({ userId: "a" });
    const pair = cookiePair(created.setCookie);
    const forged = `kamski_session=${created.session.id}.${"A".repeat(43)}`;
    await expect(sessions.readSession(requestWithCookie(forged))).resolves.toBeNull();
    const sessionReq = sessions.sessionRequirement();
    const session = await sessionReq.resolve(requestWithCookie(pair), null, []);
    expect(session.ok).toBe(true);
    if (!session.ok) {
      return;
    }
    const csrfReq = sessions.csrfRequirement(sessionReq);
    const result = await csrfReq.resolve(
      new Request("http://localhost/", {
        headers: { cookie: pair, "x-csrf-token": "A".repeat(43) },
        method: "POST",
      }),
      null,
      [session.value],
    );
    expect(result.ok).toBe(false);
  });

  it("does not verify signatures made with a placeholder secret", async () => {
    const store = createMemorySessionStore<SessionData>();
    const sessions = createSessionManager<SessionData>({ secret: CURRENT, store });
    const created = await sessions.createSession({ userId: "a" });
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode("Stryker was here!"),
      { hash: "SHA-256", name: "HMAC" },
      false,
      ["sign"],
    );
    const signature = await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`session:${created.session.id}`),
    );
    const encoded = btoa(String.fromCodePoint(...new Uint8Array(signature)))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
    const pair = `kamski_session=${created.session.id}.${encoded}`;
    await expect(sessions.readSession(requestWithCookie(pair))).resolves.toBeNull();
  });
});

describe("cookie parsing boundaries", () => {
  it("finds the session cookie among other cookies and ignores lookalike segments", async () => {
    const sessions = manager();
    const created = await sessions.createSession({ userId: "a" });
    const pair = cookiePair(created.setCookie);
    const before = new Request("http://localhost/", {
      headers: { cookie: `other=1; ${pair}` },
    });
    await expect(sessions.readSession(before)).resolves.toEqual({
      data: { userId: "a" },
      id: created.session.id,
    });
    const trailing = new Request("http://localhost/", {
      headers: { cookie: `${pair}; kamski_sessionX` },
    });
    await expect(sessions.readSession(trailing)).resolves.toEqual({
      data: { userId: "a" },
      id: created.session.id,
    });
  });

  it("compares signatures by accumulated difference and exact length", () => {
    expect(timingSafeEqual("a".repeat(43), "a".repeat(43))).toBe(true);
    expect(timingSafeEqual(`b${"a".repeat(42)}x`, "a".repeat(43))).toBe(false);
    expect(timingSafeEqual("b".repeat(43), "a".repeat(43))).toBe(false);
  });
});
