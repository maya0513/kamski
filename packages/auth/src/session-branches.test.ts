import { describe, expect, it, vi } from "vite-plus/test";
import { createMemorySessionStore, type SessionStore } from "@kamski-js/stores";
import { capRemainingMs, capRemainingMsAt, sessionReadDecision } from "./session-sliding.ts";
import {
  cookiePair,
  manager,
  requestWithCookie,
  type SessionData as Data,
} from "./session.test-helpers.ts";

describe("sliding renewal re-read", () => {
  it("returns no session when the entry vanishes before renewal", async () => {
    const inner = createMemorySessionStore<Data>();
    let reads = 0;
    const store: SessionStore<Data> = {
      scope: "process",
      delete: async (id) => inner.delete(id),
      get: async (id) => {
        reads += 1;
        return reads <= 1 ? inner.get(id) : undefined;
      },
      set: async (id, data, options) => inner.set(id, data, options),
    };
    const sessions = manager({ slidingExpiration: true, store, ttlSeconds: 3600 }),
      now = vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    try {
      const { setCookie } = await sessions.createSession({ userId: "7" });
      now.mockReturnValue(1_700_000_000_000 + 3500 * 1000);
      const request = requestWithCookie(cookiePair(setCookie));
      await expect(sessions.readSession(request)).resolves.toBeNull();
    } finally {
      now.mockRestore();
    }
  });

  it("treats a zero creation prefix as no creation time", () => {
    expect(capRemainingMs("0.abc", 1000)).toBe(0);
  });
});

describe("csrf origin check without a host header", () => {
  it("compares the origin authority with the request url authority", async () => {
    const sessions = manager(),
      { session } = await sessions.createSession({ userId: "7" }),
      token = await sessions.issueCsrfToken(session.id),
      csrfReq = sessions.csrfRequirement(sessions.sessionRequirement());
    const matching = new Request("http://example.com/act", {
      headers: { origin: "http://example.com", "x-csrf-token": token },
      method: "POST",
    });
    matching.headers.delete("host");
    await expect(csrfReq.resolve(matching, null, [session])).resolves.toMatchObject({ ok: true });
    const broken = {
      headers: new Headers({ origin: "http://example.com", "x-csrf-token": token }),
      url: "not a url",
    } as Request;
    await expect(csrfReq.resolve(broken, null, [session])).resolves.toMatchObject({ ok: false });
  });
});

describe("session rotation without a current session", () => {
  it("issues a fresh session", async () => {
    const sessions = manager();
    const rotated = await sessions.rotateSession(new Request("http://localhost/"), {
      userId: "7",
    });
    expect(rotated.session.data).toEqual({ userId: "7" });
    expect(rotated.setCookie).toContain("kamski_session=");
  });
});

describe("session read decision", () => {
  const sliding = { maxLifetimeMs: undefined, renewWithinMs: 1000, ttlSeconds: 60 };

  it("keeps, renews, and caps as a pure transition", () => {
    const base = {
      alreadyRenewed: false,
      expiresAt: 5000,
      now: 4500,
      remainingMs: undefined,
      sliding,
    };
    expect(sessionReadDecision(base)).toEqual({ kind: "renew", ttlSeconds: 60 });
    expect(sessionReadDecision({ ...base, remainingMs: 30_000 })).toEqual({
      kind: "renew",
      ttlSeconds: 30,
    });
    expect(sessionReadDecision({ ...base, remainingMs: 0 })).toEqual({ kind: "cap-exceeded" });
    expect(sessionReadDecision({ ...base, remainingMs: -1 })).toEqual({ kind: "cap-exceeded" });
    expect(sessionReadDecision({ ...base, alreadyRenewed: true })).toEqual({ kind: "keep" });
    expect(sessionReadDecision({ ...base, expiresAt: undefined })).toEqual({ kind: "keep" });
    expect(sessionReadDecision({ ...base, expiresAt: 9000 })).toEqual({ kind: "keep" });
    expect(sessionReadDecision({ ...base, sliding: undefined })).toEqual({ kind: "keep" });
    expect(capRemainingMsAt("1000.abc", 5000, 2500)).toBe(3500);
    expect(capRemainingMsAt("abc", 5000, 2500)).toBe(0);
  });
});
