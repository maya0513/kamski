import { describe, expect, it } from "vite-plus/test";
import { createMemorySessionStore } from "@kamski-js/stores";
import { createSessionManager } from "./index.ts";
import { cookiePair, requestWithCookie, type SessionData as Data } from "./session.test-helpers.ts";

const OLD_SECRET = "old-secret-old-secret-old-secret-0123";
const NEW_SECRET = "new-secret-new-secret-new-secret-4567";
const OLDER_SECRET = "older-secret-older-secret-older-89ab";

describe("session secret rotation", () => {
  it("verifies cookies and CSRF tokens signed with a previous secret", async () => {
    const store = createMemorySessionStore<Data>(),
      before = createSessionManager<Data>({ secret: OLD_SECRET, store }),
      { session, setCookie } = await before.createSession({ userId: "7" }),
      pair = cookiePair(setCookie),
      oldToken = await before.issueCsrfToken(session.id),
      after = createSessionManager<Data>({
        previousSecrets: [OLD_SECRET],
        secret: NEW_SECRET,
        store,
      });
    await expect(after.readSession(requestWithCookie(pair))).resolves.toEqual({
      data: { userId: "7" },
      id: session.id,
    });
    const sessionReq = after.sessionRequirement(),
      csrfReq = after.csrfRequirement(sessionReq),
      sessionResult = await sessionReq.resolve(requestWithCookie(pair), null, []);
    expect(sessionResult.ok).toBe(true);
    const deps = sessionResult.ok ? [sessionResult.value] : [],
      csrfResult = await csrfReq.resolve(
        new Request("http://localhost/", {
          headers: { cookie: pair, "x-csrf-token": oldToken },
        }),
        null,
        deps,
      );
    expect(csrfResult).toEqual({ ok: true, value: true });
  });

  it("signs new sessions and CSRF tokens with the current secret only", async () => {
    const store = createMemorySessionStore<Data>(),
      after = createSessionManager<Data>({
        previousSecrets: [OLD_SECRET],
        secret: NEW_SECRET,
        store,
      }),
      { session, setCookie } = await after.createSession({ userId: "8" }),
      pair = cookiePair(setCookie),
      currentOnly = createSessionManager<Data>({ secret: NEW_SECRET, store }),
      previousOnly = createSessionManager<Data>({ secret: OLD_SECRET, store });
    await expect(currentOnly.readSession(requestWithCookie(pair))).resolves.toEqual({
      data: { userId: "8" },
      id: session.id,
    });
    await expect(previousOnly.readSession(requestWithCookie(pair))).resolves.toBeNull();
    await expect(after.issueCsrfToken(session.id)).resolves.toBe(
      await currentOnly.issueCsrfToken(session.id),
    );
    await expect(after.issueCsrfToken(session.id)).resolves.not.toBe(
      await previousOnly.issueCsrfToken(session.id),
    );
  });

  it("invalidates old cookies once the previous secret is removed", async () => {
    const store = createMemorySessionStore<Data>(),
      before = createSessionManager<Data>({ secret: OLD_SECRET, store }),
      { setCookie } = await before.createSession({ userId: "9" }),
      pair = cookiePair(setCookie),
      rotated = createSessionManager<Data>({
        previousSecrets: [OLDER_SECRET, OLD_SECRET],
        secret: NEW_SECRET,
        store,
      }),
      settled = createSessionManager<Data>({ secret: NEW_SECRET, store });
    await expect(rotated.readSession(requestWithCookie(pair))).resolves.not.toBeNull();
    await expect(settled.readSession(requestWithCookie(pair))).resolves.toBeNull();
  });

  it("rejects weak, duplicated, and excessive previous secrets", () => {
    const store = createMemorySessionStore<Data>();
    expect(() =>
      createSessionManager<Data>({ previousSecrets: ["short"], secret: NEW_SECRET, store }),
    ).toThrow("each previous secret must be at least 32 bytes");
    expect(() =>
      createSessionManager<Data>({
        previousSecrets: [NEW_SECRET],
        secret: NEW_SECRET,
        store,
      }),
    ).toThrow("must not repeat");
    expect(() =>
      createSessionManager<Data>({
        previousSecrets: [OLD_SECRET, OLD_SECRET],
        secret: NEW_SECRET,
        store,
      }),
    ).toThrow("must not repeat");
    expect(() =>
      createSessionManager<Data>({
        previousSecrets: [
          OLD_SECRET,
          OLDER_SECRET,
          `${OLD_SECRET}x`,
          `${OLDER_SECRET}x`,
          `${NEW_SECRET}x`,
        ],
        secret: NEW_SECRET,
        store,
      }),
    ).toThrow("at most 4");
    expect(() =>
      createSessionManager<Data>({
        previousSecrets: "not-an-array" as unknown as string[],
        secret: NEW_SECRET,
        store,
      }),
    ).toThrow("must be an array");
    expect(() =>
      createSessionManager<Data>({
        previousSecrets: [42 as unknown as string],
        secret: NEW_SECRET,
        store,
      }),
    ).toThrow("each previous secret must be at least 32 bytes");
  });
});
