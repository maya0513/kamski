import { createDispatcher, defineRequirement, defineSecret } from "@kamski-js/backend";
import { createMemoryRateLimitStore, createMemorySessionStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import { entryOf } from "./dispatch.test-helpers.ts";
import {
  createSessionManager,
  defineDeferredSessionManager,
  defineLoginEndpoint,
  defineLogoutEndpoint,
  defineRoleRequirement,
} from "./index.ts";
import {
  cookiePair,
  manager,
  requestWithCookie,
  type SessionData,
} from "./session.test-helpers.ts";

describe("requirement instance wiring", () => {
  it("rejects a CSRF requirement bound to another manager instance", () => {
    const first = manager(),
      second = manager();
    expect(() => first.csrfRequirement(second.sessionRequirement())).toThrow("instance mismatch");
    expect(() => first.csrfRequirement(first.sessionRequirement())).not.toThrow();
  });

  it("rejects a CSRF requirement without a session provider", () => {
    const sessions = manager(),
      plain = defineRequirement("session", () => ({
        ok: true as const,
        value: { data: { userId: "u-1" }, destroy: async () => undefined, id: "s-1" },
      }));
    expect(() => sessions.csrfRequirement(plain as never)).toThrow("does not provide a session");
  });

  it("rejects a role requirement without a session provider", () => {
    const plain = defineRequirement("signed-in", () => ({
      ok: true as const,
      value: { data: { userId: "member" }, id: "s-1" },
    }));
    expect(() =>
      defineRoleRequirement(plain as never, {
        minimum: "member",
        order: ["viewer", "member"],
        roleOf: (session: { data: SessionData }) => session.data.userId,
      }),
    ).toThrow("does not provide a session");
  });

  it("rejects a logout endpoint pairing requirements from different instances", () => {
    const first = manager(),
      second = manager(),
      secondSession = second.sessionRequirement();
    expect(() =>
      defineLogoutEndpoint({
        csrfRequirement: second.csrfRequirement(secondSession),
        sessionRequirement: first.sessionRequirement(),
      }),
    ).toThrow("instance mismatch");
  });

  it("keeps deferred requirement identity stable before and after binding", async () => {
    const deferred = defineDeferredSessionManager<SessionData>({
        secret: defineSecret({
          developmentDefault: "d".repeat(40),
          name: "SESSION_SECRET",
        }),
        store: createMemorySessionStore<SessionData>(),
      }),
      sessionRequirement = deferred.sessions.sessionRequirement(),
      csrfRequirement = deferred.sessions.csrfRequirement(sessionRequirement),
      other = manager();
    expect(deferred.sessions.sessionRequirement()).toBe(sessionRequirement);
    expect(deferred.sessions.csrfRequirement(sessionRequirement)).toBe(csrfRequirement);
    expect(() => deferred.sessions.csrfRequirement(other.sessionRequirement())).toThrow(
      "instance mismatch",
    );
    deferred.bind(undefined);
    const { session, setCookie } = await deferred.sessions.createSession({ userId: "u-1" }),
      pair = cookiePair(setCookie),
      resolved = await sessionRequirement.resolve(requestWithCookie(pair), null, []);
    expect(resolved.ok).toBe(true);
    const token = await deferred.sessions.issueCsrfToken(session.id),
      csrf = await csrfRequirement.resolve(
        new Request("http://localhost/", {
          headers: { cookie: pair, "x-csrf-token": token },
          method: "POST",
        }),
        null,
        resolved.ok ? [resolved.value] : [],
      );
    expect(csrf.ok).toBe(true);
  });
});

describe("store failure handling", () => {
  it("answers 500 instead of 401 when the session store read fails", async () => {
    const inner = createMemorySessionStore<SessionData>(),
      sessions = createSessionManager<SessionData>({
        secret: "s".repeat(40),
        store: {
          delete: async (id) => inner.delete(id),
          get: async () => {
            throw new Error("store unavailable");
          },
          scope: "process",
          set: async (id, data, options) => inner.set(id, data, options),
        },
      }),
      { setCookie } = await sessions.createSession({ userId: "u-1" }),
      endpoint = defineLogoutEndpoint({
        csrfRequirement: sessions.csrfRequirement(sessions.sessionRequirement()),
        sessionRequirement: sessions.sessionRequirement(),
      }),
      handler = createDispatcher([entryOf(endpoint)], null),
      response = await handler(
        new Request("http://localhost/api/logout", {
          headers: { cookie: cookiePair(setCookie), "x-csrf-token": "x".repeat(43) },
          method: "POST",
        }),
      );
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: "internal_error" });
  });

  it("issues no cookie when the session store write fails at login", async () => {
    const sessions = createSessionManager<SessionData>({
        secret: "s".repeat(40),
        store: {
          delete: async () => undefined,
          get: async () => undefined,
          scope: "process",
          set: async () => {
            throw new Error("store unavailable");
          },
        },
      }),
      endpoint = defineLoginEndpoint({
        authenticate: () => ({ id: "u-1", name: "Mina" }),
        output: v.object({ name: v.string() }),
        present: (principal) => ({ name: principal.name }),
        rateLimits: [{ limit: 5, store: createMemoryRateLimitStore(), windowSeconds: 60 }],
        session: (principal): SessionData => ({ userId: principal.id }),
        sessions,
      }),
      handler = createDispatcher([entryOf(endpoint)], null),
      response = await handler(
        new Request("http://localhost/api/login", {
          body: JSON.stringify({ email: "mina@example.com", password: "correct" }),
          headers: { "content-type": "application/json" },
          method: "POST",
        }),
      );
    expect(response.status).toBe(500);
    expect(response.headers.getSetCookie()).toEqual([]);
    await expect(sessions.createSession({ userId: "u-1" })).rejects.toThrow("store unavailable");
  });
});

describe("password reset store failure handling", () => {
  it("answers 500 instead of a uniform success or invalid token", async () => {
    const { definePasswordResetConfirmEndpoint, definePasswordResetRequestEndpoint } =
        await import("./password-reset-endpoints.ts"),
      failingStore = {
        atomicity: "transactional" as const,
        issueReplacingPreviousAndEnqueueingMailAtomically: async () => {
          throw new Error("store unavailable");
        },
        redeemClaimingTokenUpdatingPasswordAndEpochAtomically: async () => {
          throw new Error("store unavailable");
        },
        scope: "process" as const,
      },
      rateLimits = [{ limit: 5, store: createMemoryRateLimitStore(), windowSeconds: 60 }],
      handler = createDispatcher(
        [
          entryOf(
            definePasswordResetRequestEndpoint({
              findUser: () => ({ email: "mina@example.com", id: "u-1", name: "Mina" }),
              mail: () => ({ body: "reset", subject: "Reset" }),
              rateLimits,
              recipient: (user) => user.email,
              site: () => "https://example.com",
              store: () => failingStore,
              userId: (user) => user.id,
            }),
          ),
          entryOf(
            definePasswordResetConfirmEndpoint({
              hashPassword: async (password) => `hash:${password}`,
              passwordPolicy: { maxLength: 128, minLength: 8 },
              rateLimits,
              store: () => failingStore,
            }),
          ),
        ],
        null,
      ),
      post = async (path: string, body: unknown): Promise<Response> =>
        handler(
          new Request(`http://localhost${path}`, {
            body: JSON.stringify(body),
            headers: { "content-type": "application/json" },
            method: "POST",
          }),
        );
    expect((await post("/api/password-reset/request", { email: "mina@example.com" })).status).toBe(
      500,
    );
    expect(
      (
        await post("/api/password-reset/confirm", {
          password: "new-password",
          token: "some-token",
        })
      ).status,
    ).toBe(500);
  });
});
