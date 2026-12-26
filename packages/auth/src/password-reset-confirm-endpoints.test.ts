import { createDispatcher, setClientIp } from "@kamski-js/backend";
import { entryOf } from "./dispatch.test-helpers.ts";
import {
  createMemoryRateLimitStore,
  type MailOutboxStore,
  type PasswordResetStore,
  type RateLimitStore,
} from "@kamski-js/stores";
import {
  createSqliteDriver,
  createSqliteMailOutboxStore,
  createSqlitePasswordResetStore,
} from "@kamski-js/stores/sqlite";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import {
  definePasswordResetConfirmEndpoint,
  definePasswordResetRequestEndpoint,
  type PasswordResetConfirmEndpointOptions,
  type PasswordResetRequestEndpointOptions,
} from "./password-reset-endpoints.ts";

interface User {
  email: string;
  id: string;
  name: string;
}

interface Ctx {
  events: string[];
  outbox: MailOutboxStore;
  rateLimitStore: RateLimitStore;
  reset: PasswordResetStore;
  site: string | undefined;
  users: User[];
}

function makeCtx(site: string | null = "https://example.com"): Ctx {
  const driver = createSqliteDriver(new DatabaseSync(":memory:"), "process");
  return {
    events: [],
    outbox: createSqliteMailOutboxStore({ driver }),
    rateLimitStore: createMemoryRateLimitStore(),
    reset: createSqlitePasswordResetStore({
      credentials: {
        epochColumn: "auth_version",
        initialEpoch: 1,
        passwordHashColumn: "password_hash",
        table: "user_credentials",
        userIdColumn: "user_id",
      },
      driver,
    }),
    site: site ?? undefined,
    users: [{ email: "mina@example.com", id: "u-mina", name: "Mina" }],
  };
}

function requestOptions(
  overrides: Partial<PasswordResetRequestEndpointOptions<Ctx, User>> = {},
): PasswordResetRequestEndpointOptions<Ctx, User> {
  return {
    afterIssue: (ctx) => {
      ctx.events.push("afterIssue");
    },
    findUser: (email, ctx) => ctx.users.find((user) => user.email === email.trim().toLowerCase()),
    mail: (user, link) => ({
      body: `Hello ${user.name}, reset here: ${link}`,
      subject: "Reset your password",
    }),
    rateLimits: [
      { limit: 3, store: (ctx: Readonly<Ctx>) => ctx.rateLimitStore, windowSeconds: 900 },
      {
        key: "ip",
        limit: 10,
        onMissingIp: "reject",
        store: (ctx: Readonly<Ctx>) => ctx.rateLimitStore,
        windowSeconds: 900,
      },
    ],
    recipient: (user) => user.email,
    site: (ctx) => ctx.site,
    store: (ctx) => ctx.reset,
    userId: (user) => user.id,
    ...overrides,
  };
}

function confirmOptions(
  overrides: Partial<PasswordResetConfirmEndpointOptions<Ctx>> = {},
): PasswordResetConfirmEndpointOptions<Ctx> {
  return {
    hashPassword: async (password) => `hash:${password}`,
    onRedeemed: (redeemed, ctx) => {
      ctx.events.push(`redeemed:${redeemed.userId}:${redeemed.epoch}`);
    },
    passwordPolicy: { maxLength: 128, minLength: 8 },
    rateLimits: [
      {
        key: "ip",
        limit: 10,
        onMissingIp: "reject",
        store: (ctx: Readonly<Ctx>) => ctx.rateLimitStore,
        windowSeconds: 900,
      },
    ],
    store: (ctx) => ctx.reset,
    ...overrides,
  };
}

function makeHandler(ctx: Ctx, request = requestOptions(), confirm = confirmOptions()) {
  return createDispatcher(
    [
      entryOf(definePasswordResetRequestEndpoint(request)),
      entryOf(definePasswordResetConfirmEndpoint(confirm)),
    ],
    ctx,
  );
}

function post(path: string, body: unknown, ip: string | null = "203.0.113.10"): Request {
  const request = new Request(`http://localhost${path}`, {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  if (ip !== null) {
    setClientIp(request, ip);
  }
  return request;
}

async function tokenFromOutbox(ctx: Ctx): Promise<string> {
  const entries = await ctx.outbox.list(),
    body = entries[0]?.body ?? "",
    match = /token=(?<token>[A-Za-z0-9_-]+)/u.exec(body);
  if (match === null) {
    throw new Error("expected a reset token in the outbox");
  }
  return match.groups?.token as string;
}

describe("definePasswordResetConfirmEndpoint", () => {
  it("redeems once, reports the epoch, and answers invalid tokens uniformly", async () => {
    const ctx = makeCtx(),
      handler = makeHandler(ctx);
    await handler(post("/api/password-reset/request", { email: "mina@example.com" }));
    const token = await tokenFromOutbox(ctx);
    const short = await handler(post("/api/password-reset/confirm", { password: "short", token }));
    expect(short.status).toBe(400);
    const confirmed = await handler(
      post("/api/password-reset/confirm", { password: "new-password", token }),
    );
    expect(confirmed.status).toBe(200);
    await expect(confirmed.json()).resolves.toEqual({ ok: true });
    expect(ctx.events).toEqual(["afterIssue", "redeemed:u-mina:2"]);
    for (const reused of [token, "no-such-token"]) {
      const response = await handler(
        post("/api/password-reset/confirm", { password: "other-password", token: reused }),
      );
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ error: "invalid_token" });
    }
  });

  it("honors a custom path and clock", async () => {
    const ctx = makeCtx(),
      handler = makeHandler(
        ctx,
        requestOptions({ now: () => 1000 }),
        confirmOptions({ now: () => 2000, path: "/api/reset/confirm" }),
      );
    await handler(post("/api/password-reset/request", { email: "mina@example.com" }));
    const token = await tokenFromOutbox(ctx),
      response = await handler(post("/api/reset/confirm", { password: "new-password", token }));
    expect(response.status).toBe(200);
  });

  it("rate limits failures per ip, resets on success, and supports custom and shared keys", async () => {
    const ctx = makeCtx(),
      handler = makeHandler(
        ctx,
        requestOptions(),
        confirmOptions({
          rateLimits: [
            {
              key: "ip",
              limit: 2,
              onMissingIp: "reject",
              store: (context: Readonly<Ctx>) => context.rateLimitStore,
              windowSeconds: 900,
            },
          ],
        }),
      );
    const bad = { password: "new-password", token: "bad-token" };
    expect((await handler(post("/api/password-reset/confirm", bad))).status).toBe(400);
    expect((await handler(post("/api/password-reset/confirm", bad, null))).status).toBe(429);
    await handler(post("/api/password-reset/request", { email: "mina@example.com" }));
    const token = await tokenFromOutbox(ctx);
    expect(
      (await handler(post("/api/password-reset/confirm", { password: "new-password", token })))
        .status,
    ).toBe(200);
    expect((await handler(post("/api/password-reset/confirm", bad))).status).toBe(400);
    expect((await handler(post("/api/password-reset/confirm", bad))).status).toBe(400);
    expect((await handler(post("/api/password-reset/confirm", bad))).status).toBe(429);
    expect((await handler(post("/api/password-reset/confirm", bad, "203.0.113.11"))).status).toBe(
      400,
    );
    const customCtx = makeCtx(),
      custom = makeHandler(
        customCtx,
        requestOptions(),
        confirmOptions({
          rateLimits: [
            {
              key: () => "confirm",
              limit: 1,
              store: (context: Readonly<Ctx>) => context.rateLimitStore,
              windowSeconds: 900,
            },
          ],
        }),
      );
    expect((await custom(post("/api/password-reset/confirm", bad))).status).toBe(400);
    expect((await custom(post("/api/password-reset/confirm", bad))).status).toBe(429);
    const sharedCtx = makeCtx(),
      shared = makeHandler(
        sharedCtx,
        requestOptions(),
        confirmOptions({
          rateLimits: [
            {
              limit: 1,
              store: (context: Readonly<Ctx>) => context.rateLimitStore,
              windowSeconds: 900,
            },
          ],
        }),
      );
    expect((await shared(post("/api/password-reset/confirm", bad))).status).toBe(400);
    expect((await shared(post("/api/password-reset/confirm", bad))).status).toBe(429);
  });

  it("rejects declarations without rate limits or with a bad password policy", () => {
    expect(() =>
      definePasswordResetConfirmEndpoint(confirmOptions({ rateLimits: [] as never })),
    ).toThrow("at least one rate limit");
    expect(() =>
      definePasswordResetConfirmEndpoint({
        ...confirmOptions(),
        rateLimit: { limit: 1 },
      } as never),
    ).toThrow("rateLimits as an array");
    for (const passwordPolicy of [
      { maxLength: 128, minLength: 0 },
      { maxLength: 4, minLength: 8 },
      { maxLength: 128.5, minLength: 8 },
      { maxLength: 128, minLength: 8.5 },
    ]) {
      expect(() => definePasswordResetConfirmEndpoint(confirmOptions({ passwordPolicy }))).toThrow(
        "passwordPolicy",
      );
    }
  });

  it("rejects a store that does not declare transactional atomicity", async () => {
    const ctx = makeCtx(),
      handler = makeHandler(
        ctx,
        requestOptions(),
        confirmOptions({
          store: () => ({ ...ctx.reset, atomicity: "single-process" }) as never,
        }),
      );
    const response = await handler(
      post("/api/password-reset/confirm", { password: "new-password", token: "token" }),
    );
    expect(response.status).toBe(500);
  });
});

describe("password reset confirm awaiting", () => {
  it("does not settle until onRedeemed settles", async () => {
    const ctx = makeCtx();
    const gate = Promise.withResolvers<undefined>();
    const handler = makeHandler(
      ctx,
      requestOptions(),
      confirmOptions({ onRedeemed: async () => gate.promise }),
    );
    await handler(post("/api/password-reset/request", { email: "mina@example.com" }));
    const token = await tokenFromOutbox(ctx);
    let settled = false;
    const pending = handler(
      post("/api/password-reset/confirm", { password: "new-password", token }),
    ).then((value) => {
      settled = true;
      return value;
    });
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(settled).toBe(false);
    gate.resolve(undefined);
    await expect(pending).resolves.toMatchObject({ status: 200 });
  });
});

describe("password reset declaration subjects", () => {
  it("names the endpoint for a singular rateLimit declaration", () => {
    expect(() =>
      definePasswordResetRequestEndpoint({ ...requestOptions(), rateLimit: { limit: 1 } } as never),
    ).toThrow("password reset request endpoint declares rateLimit");
    expect(() =>
      definePasswordResetConfirmEndpoint({ ...confirmOptions(), rateLimit: { limit: 1 } } as never),
    ).toThrow("password reset confirm endpoint declares rateLimit");
  });
});

describe("password reset request key normalization and awaiting", () => {
  it("counts trimmed lowercased emails together and waits for issuing", async () => {
    const ctx = makeCtx();
    const gate = Promise.withResolvers<undefined>();
    const recorded: string[] = [];
    const recording: RateLimitStore = {
      ...ctx.rateLimitStore,
      consume: async (key, options) => {
        recorded.push(key);
        return ctx.rateLimitStore.consume(key, options);
      },
    };
    const handler = makeHandler(
      ctx,
      requestOptions({
        rateLimits: [{ limit: 3, store: () => recording, windowSeconds: 900 }],
        store: () => ({
          ...ctx.reset,
          issueReplacingPreviousAndEnqueueingMailAtomically: async (input) => {
            await gate.promise;
            await ctx.reset.issueReplacingPreviousAndEnqueueingMailAtomically(input);
          },
        }),
      }),
    );
    let settled = false;
    const first = handler(post("/api/password-reset/request", { email: "mina@example.com" })).then(
      (value) => {
        settled = true;
        return value;
      },
    );
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(settled).toBe(false);
    gate.resolve(undefined);
    await expect(first).resolves.toMatchObject({ status: 200 });
    for (const email of [" Nobody@Example.com ", "nobody@example.com", "NOBODY@EXAMPLE.COM"]) {
      const response = await handler(post("/api/password-reset/request", { email }));
      expect(response.status).toBe(200);
    }
    const blocked = await handler(
      post("/api/password-reset/request", { email: " nobody@example.com" }),
    );
    expect(blocked.status).toBe(429);
    expect(recorded.some((key) => key.endsWith("nobody@example.com"))).toBe(true);
    expect(recorded.some((key) => key.includes("NOBODY"))).toBe(false);
  });
});
