import { createDispatcher } from "@kamski-js/backend";
import {
  createMemoryRateLimitStore,
  type PasswordChangeStore,
  type RateLimitStore,
} from "@kamski-js/stores";
import { createSqliteDriver, createSqlitePasswordChangeStore } from "@kamski-js/stores/sqlite";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import { entryOf } from "./dispatch.test-helpers.ts";
import {
  definePasswordChangeEndpoint,
  type PasswordChangeEndpointOptions,
} from "./password-change-endpoints.ts";
import { cookiePair, manager, type SessionData } from "./session.test-helpers.ts";

interface Ctx {
  change: PasswordChangeStore;
  events: string[];
  rateLimitStore: RateLimitStore;
}

function makeCtx(): Ctx {
  const driver = createSqliteDriver(new DatabaseSync(":memory:"), "process");
  return {
    change: createSqlitePasswordChangeStore({
      credentials: {
        epochColumn: "auth_version",
        initialEpoch: 1,
        passwordHashColumn: "password_hash",
        table: "user_credentials",
        userIdColumn: "user_id",
      },
      driver,
    }),
    events: [],
    rateLimitStore: createMemoryRateLimitStore(),
  };
}

function options(
  sessions: ReturnType<typeof manager>,
  overrides: Partial<PasswordChangeEndpointOptions<Ctx, SessionData>> = {},
): PasswordChangeEndpointOptions<Ctx, SessionData> {
  const sessionRequirement = sessions.sessionRequirement();
  return {
    csrfRequirement: sessions.csrfRequirement(sessionRequirement),
    hashPassword: async (password) => `hash:${password}`,
    now: () => 1000,
    onChanged: (changed, session, ctx) => {
      ctx.events.push(`changed:${changed.userId}:${changed.epoch}:${session.data.userId}`);
    },
    passwordPolicy: { maxLength: 128, minLength: 8 },
    rateLimits: [{ limit: 5, store: (ctx) => ctx.rateLimitStore, windowSeconds: 60 }],
    sessionRequirement,
    store: (ctx) => ctx.change,
    userId: (session) => session.data.userId,
    verifyCurrentPassword: async (userId, password) =>
      password === "current-password" ? { expectedPasswordHash: null } : null,
    ...overrides,
  };
}

async function signedIn(sessions: ReturnType<typeof manager>) {
  const { session, setCookie } = await sessions.createSession({ userId: "u-1" }),
    token = await sessions.issueCsrfToken(session.id);
  return { cookie: cookiePair(setCookie), token };
}

function changeRequest(
  body: { currentPassword: string; newPassword: string },
  auth?: { cookie: string; token: string },
  path = "/api/password-change",
): Request {
  return new Request(`http://localhost${path}`, {
    body: JSON.stringify(body),
    headers: {
      "content-type": "application/json",
      ...(auth === undefined ? {} : { cookie: auth.cookie, "x-csrf-token": auth.token }),
    },
    method: "POST",
  });
}

describe("definePasswordChangeEndpoint", () => {
  it("requires a session and CSRF, then changes the password and reports the new epoch", async () => {
    const sessions = manager(),
      ctx = makeCtx(),
      endpoint = definePasswordChangeEndpoint(options(sessions)),
      handler = createDispatcher([entryOf(endpoint)], ctx),
      auth = await signedIn(sessions),
      body = { currentPassword: "current-password", newPassword: "new-password" };
    expect(endpoint.method).toBe("POST");
    expect(endpoint.path).toBe("/api/password-change");
    expect(Object.keys(endpoint.errors).toSorted()).toEqual(["400", "429"]);
    expect((await handler(changeRequest(body))).status).toBe(401);
    expect(
      (await handler(changeRequest(body, { cookie: auth.cookie, token: "wrong" }))).status,
    ).toBe(403);
    const wrong = await handler(
      changeRequest({ currentPassword: "nope", newPassword: "new-password" }, auth),
    );
    expect(wrong.status).toBe(400);
    await expect(wrong.json()).resolves.toEqual({ error: "invalid_current_password" });
    expect(
      (
        await handler(
          changeRequest({ currentPassword: "current-password", newPassword: "short" }, auth),
        )
      ).status,
    ).toBe(400);
    const ok = await handler(changeRequest(body, auth));
    expect(ok.status).toBe(200);
    await expect(ok.json()).resolves.toEqual({ ok: true });
    expect(ctx.events).toEqual(["changed:u-1:2:u-1"]);
  });

  it("changes without an onChanged hook or a declared clock", async () => {
    const sessions = manager(),
      ctx = makeCtx(),
      declared = options(sessions);
    delete declared.now;
    delete declared.onChanged;
    const endpoint = definePasswordChangeEndpoint(declared),
      handler = createDispatcher([entryOf(endpoint)], ctx),
      auth = await signedIn(sessions),
      response = await handler(
        changeRequest({ currentPassword: "current-password", newPassword: "new-password" }, auth),
      );
    expect(response.status).toBe(200);
    expect(ctx.events).toEqual([]);
  });

  it("reports a concurrent change as an invalid current password", async () => {
    const sessions = manager(),
      ctx = makeCtx(),
      endpoint = definePasswordChangeEndpoint(
        options(sessions, {
          verifyCurrentPassword: async () => ({ expectedPasswordHash: "hash:stale" }),
        }),
      ),
      handler = createDispatcher([entryOf(endpoint)], ctx),
      auth = await signedIn(sessions),
      response = await handler(
        changeRequest({ currentPassword: "current-password", newPassword: "new-password" }, auth),
      );
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "invalid_current_password" });
    expect(ctx.events).toEqual([]);
  });
});

describe("definePasswordChangeEndpoint declarations", () => {
  it("limits failed attempts per session by default and clears them on success", async () => {
    const sessions = manager(),
      ctx = makeCtx(),
      endpoint = definePasswordChangeEndpoint(
        options(sessions, {
          rateLimits: [{ limit: 2, store: (c) => c.rateLimitStore, windowSeconds: 60 }],
        }),
      ),
      handler = createDispatcher([entryOf(endpoint)], ctx),
      auth = await signedIn(sessions),
      wrong = { currentPassword: "nope", newPassword: "new-password" },
      right = { currentPassword: "current-password", newPassword: "new-password" };
    expect((await handler(changeRequest(wrong, auth))).status).toBe(400);
    expect((await handler(changeRequest(right, auth))).status).toBe(200);
    expect((await handler(changeRequest(wrong, auth))).status).toBe(400);
    expect((await handler(changeRequest(wrong, auth))).status).toBe(400);
    expect((await handler(changeRequest(right, auth))).status).toBe(429);
  });

  it("accepts explicit session, ip, and custom rate limit keys and a custom path", async () => {
    const sessions = manager(),
      ctx = makeCtx(),
      endpoint = definePasswordChangeEndpoint(
        options(sessions, {
          path: "/account/password",
          rateLimits: [
            { key: "session", limit: 5, store: (c) => c.rateLimitStore, windowSeconds: 60 },
            {
              key: "ip",
              limit: 5,
              onMissingIp: "shared",
              store: (c) => c.rateLimitStore,
              windowSeconds: 60,
            },
            {
              key: async () => "custom",
              limit: 5,
              store: (c) => c.rateLimitStore,
              windowSeconds: 60,
            },
          ],
        }),
      ),
      handler = createDispatcher([entryOf(endpoint)], ctx),
      auth = await signedIn(sessions);
    expect(endpoint.path).toBe("/account/password");
    expect(
      (
        await handler(
          changeRequest(
            { currentPassword: "current-password", newPassword: "new-password" },
            auth,
            "/account/password",
          ),
        )
      ).status,
    ).toBe(200);
  });

  it("rejects declarations without rate limits or a valid password policy", () => {
    const sessions = manager();
    expect(() =>
      definePasswordChangeEndpoint(options(sessions, { rateLimits: [] as never })),
    ).toThrow("password change endpoint must declare at least one rate limit in rateLimits");
    expect(() =>
      definePasswordChangeEndpoint({
        ...options(sessions),
        rateLimit: { limit: 1, store: createMemoryRateLimitStore(), windowSeconds: 60 },
      } as never),
    ).toThrow("password change endpoint declares rateLimit: declare rateLimits as an array");
    for (const passwordPolicy of [
      { maxLength: 128, minLength: 0 },
      { maxLength: 4, minLength: 8 },
      { maxLength: 128.5, minLength: 8 },
    ]) {
      expect(() => definePasswordChangeEndpoint(options(sessions, { passwordPolicy }))).toThrow(
        "password change endpoint passwordPolicy must declare integer lengths with 1 <= minLength <= maxLength",
      );
    }
    for (const passwordPolicy of [
      { maxLength: 1, minLength: 1 },
      { maxLength: 8, minLength: 8 },
      { maxLength: 128, minLength: 1 },
    ]) {
      expect(() =>
        definePasswordChangeEndpoint(options(sessions, { passwordPolicy })),
      ).not.toThrow();
    }
  });

  it("names a broken userId or verifyCurrentPassword return", async () => {
    const sessions = manager(),
      ctx = makeCtx(),
      body = { currentPassword: "current-password", newPassword: "new-password" },
      auth = await signedIn(sessions),
      errors: unknown[] = [],
      userIdMessage =
        "password change endpoint userId(session) must return the signed-in user's non-empty id",
      expectedMessage =
        "password change endpoint verifyCurrentPassword must return null when the current password does not match, or { expectedPasswordHash } with the stored hash, or null expectedPasswordHash when no credential row exists yet";
    const check = async (
      overrides: Partial<PasswordChangeEndpointOptions<Ctx, SessionData>>,
      message: string,
    ): Promise<void> => {
      const endpoint = definePasswordChangeEndpoint(options(sessions, overrides)),
        handler = createDispatcher([entryOf(endpoint)], ctx, {
          hooks: {
            onError: (error) => {
              errors.push(error);
            },
          },
        });
      expect((await handler(changeRequest(body, auth))).status).toBe(500);
      expect((errors.at(-1) as Error).message).toBe(message);
    };
    await check({ userId: () => "" }, userIdMessage);
    await check({ userId: () => 42 as never }, userIdMessage);
    await check(
      { verifyCurrentPassword: async () => ({ expectedPasswordHash: "" }) },
      expectedMessage,
    );
    await check(
      { verifyCurrentPassword: async () => ({ expectedPasswordHash: 42 as never }) },
      expectedMessage,
    );
    expect(errors).toHaveLength(4);
  });
});

describe("definePasswordChangeEndpoint boundaries", () => {
  it("declares the password lengths and the invalid-current-password error", async () => {
    const sessions = manager(),
      ctx = makeCtx(),
      endpoint = definePasswordChangeEndpoint(
        options(sessions, {
          rateLimits: [{ limit: 20, store: (c) => c.rateLimitStore, windowSeconds: 60 }],
        }),
      ),
      handler = createDispatcher([entryOf(endpoint)], ctx),
      auth = await signedIn(sessions);
    expect((endpoint.input.body as unknown as { description?: unknown }).description).toEqual({
      kind: "object",
      shape: {
        currentPassword: { kind: "string", maxLength: 128, minLength: 1 },
        newPassword: { kind: "string", maxLength: 128, minLength: 8 },
      },
    });
    expect(
      ((endpoint.errors[400] as { schema: unknown }).schema as { description?: unknown })
        .description,
    ).toEqual({
      kind: "object",
      shape: { error: { kind: "literal", value: "invalid_current_password" } },
    });
    const bodies = [
        { currentPassword: "", newPassword: "new-password" },
        { currentPassword: "c".repeat(129), newPassword: "new-password" },
        { currentPassword: "current-password", newPassword: "1234567" },
        { currentPassword: "current-password", newPassword: "n".repeat(129) },
      ],
      responses = await Promise.all(bodies.map(async (body) => handler(changeRequest(body, auth)))),
      payloads = await Promise.all(responses.map(async (response) => response.json()));
    expect(responses.map((response) => response.status)).toEqual([400, 400, 400, 400]);
    for (const payload of payloads) {
      expect(payload).not.toEqual({ error: "invalid_current_password" });
    }
    const shortestCurrent = await handler(
      changeRequest({ currentPassword: "c", newPassword: "new-password" }, auth),
    );
    expect(shortestCurrent.status).toBe(400);
    await expect(shortestCurrent.json()).resolves.toEqual({
      error: "invalid_current_password",
    });
    const longestNew = "n".repeat(128),
      longest = await handler(
        changeRequest({ currentPassword: "current-password", newPassword: longestNew }, auth),
      );
    expect(longest.status).toBe(200);
  });

  it("keys rate limits by the declared key function result", async () => {
    const sessions = manager(),
      ctx = makeCtx(),
      seen: unknown[] = [];
    let calls = 0;
    const endpoint = definePasswordChangeEndpoint(
        options(sessions, {
          rateLimits: [
            {
              key: (keyCtx) => {
                calls += 1;
                seen.push(keyCtx);
                return `key-${calls}`;
              },
              limit: 1,
              store: (c) => c.rateLimitStore,
              windowSeconds: 60,
            },
          ],
        }),
      ),
      handler = createDispatcher([entryOf(endpoint)], ctx),
      auth = await signedIn(sessions),
      wrong = { currentPassword: "nope", newPassword: "new-password" };
    expect((await handler(changeRequest(wrong, auth))).status).toBe(400);
    expect((await handler(changeRequest(wrong, auth))).status).toBe(400);
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(
      seen.every(
        (keyCtx) =>
          (keyCtx as Ctx).rateLimitStore === ctx.rateLimitStore &&
          (keyCtx as Ctx).change === ctx.change,
      ),
    ).toBe(true);
  });

  it("waits for the onChanged hook to settle", async () => {
    const sessions = manager(),
      ctx = makeCtx(),
      gate = Promise.withResolvers<undefined>(),
      endpoint = definePasswordChangeEndpoint(
        options(sessions, { onChanged: async () => gate.promise }),
      ),
      handler = createDispatcher([entryOf(endpoint)], ctx),
      auth = await signedIn(sessions);
    let settled = false;
    const pending = handler(
      changeRequest({ currentPassword: "current-password", newPassword: "new-password" }, auth),
    ).then((response) => {
      settled = true;
      return response;
    });
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(settled).toBe(false);
    gate.resolve(undefined);
    expect((await pending).status).toBe(200);
  });
});
