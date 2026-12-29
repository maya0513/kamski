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
import { describe, expect, it, vi } from "vite-plus/test";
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
      html: `<p>Hello ${user.name}, reset <a href="${link}">here</a></p>`,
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

describe("definePasswordResetRequestEndpoint", () => {
  it("answers uniformly and only mails a known account", async () => {
    const ctx = makeCtx(),
      handler = makeHandler(ctx);
    const known = await handler(
      post("/api/password-reset/request", { email: " Mina@Example.com " }),
    );
    expect(known.status).toBe(200);
    await expect(known.json()).resolves.toEqual({ ok: true });
    const entries = await ctx.outbox.list();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.recipient).toBe("mina@example.com");
    expect(entries[0]?.subject).toBe("Reset your password");
    expect(entries[0]?.body).toContain("https://example.com/reset-password?token=");
    expect(entries[0]?.html).toContain('<a href="https://example.com/reset-password?token=');
    expect(entries[0]?.idempotencyKey).toMatch(/^password-reset:/u);
    expect(ctx.events).toEqual(["afterIssue"]);
    for (const email of ["nobody@example.com", "not-an-email"]) {
      const response = await handler(post("/api/password-reset/request", { email }));
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ ok: true });
    }
    expect(await ctx.outbox.list()).toHaveLength(1);
    expect(ctx.events).toEqual(["afterIssue"]);
  });

  it("refuses every request when no site is declared, before looking up the account", async () => {
    for (const site of [undefined, ""]) {
      const ctx = makeCtx(site ?? null),
        findUser = vi.fn(() => ctx.users[0]),
        handler = makeHandler(ctx, requestOptions({ findUser }));
      for (const email of ["mina@example.com", "nobody@example.com"]) {
        const response = await handler(post("/api/password-reset/request", { email }));
        expect(response.status).toBe(500);
      }
      expect(findUser).not.toHaveBeenCalled();
      expect(await ctx.outbox.list()).toEqual([]);
    }
  });

  it("keeps the issued mail when afterIssue fails and honors path, resetPath, ttl, and now", async () => {
    const ctx = makeCtx(),
      handler = makeHandler(
        ctx,
        requestOptions({
          afterIssue: () => {
            throw new Error("queue unavailable");
          },
          now: () => 5000,
          path: "/api/reset",
          resetPath: "/account/reset",
          ttlMs: 60_000,
        }),
      );
    const response = await handler(post("/api/reset", { email: "mina@example.com" }));
    expect(response.status).toBe(200);
    const entries = await ctx.outbox.list();
    expect(entries[0]?.body).toContain("https://example.com/account/reset?token=");
    expect(entries[0]?.createdAt).toBe(5000);
    const token = await tokenFromOutbox(ctx);
    const late = await handler(
      post("/api/password-reset/confirm", { password: "new-password", token }),
    );
    expect(late.status).toBe(400);
  });

  it("rate limits per normalized email by default and per declared custom or ip keys", async () => {
    const ctx = makeCtx(),
      handler = makeHandler(ctx);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      expect(
        (await handler(post("/api/password-reset/request", { email: "Nobody@Example.com" })))
          .status,
      ).toBe(200);
    }
    const blocked = await handler(
      post("/api/password-reset/request", { email: "nobody@example.com" }),
    );
    expect(blocked.status).toBe(429);
    expect(
      (await handler(post("/api/password-reset/request", { email: "other@example.com" }))).status,
    ).toBe(200);
    expect(
      (await handler(post("/api/password-reset/request", { email: "third@example.com" }, null)))
        .status,
    ).toBe(429);
    const customCtx = makeCtx(),
      custom = makeHandler(
        customCtx,
        requestOptions({
          rateLimits: [
            {
              key: (email: string) => email.split("@")[1] ?? email,
              limit: 1,
              store: (context: Readonly<Ctx>) => context.rateLimitStore,
              windowSeconds: 900,
            },
          ],
        }),
      );
    expect(
      (await custom(post("/api/password-reset/request", { email: "a@example.com" }))).status,
    ).toBe(200);
    expect(
      (await custom(post("/api/password-reset/request", { email: "b@example.com" }))).status,
    ).toBe(429);
  });

  it("rejects declarations without rate limits, a bad ttl, or a bad resetPath", () => {
    expect(() =>
      definePasswordResetRequestEndpoint(requestOptions({ rateLimits: [] as never })),
    ).toThrow("at least one rate limit");
    expect(() =>
      definePasswordResetRequestEndpoint({
        ...requestOptions(),
        rateLimit: { limit: 1 },
      } as never),
    ).toThrow("rateLimits as an array");
    for (const ttlMs of [0, -1, 1.5]) {
      expect(() => definePasswordResetRequestEndpoint(requestOptions({ ttlMs }))).toThrow("ttlMs");
    }
    for (const resetPath of ["reset", "//evil.example", "/reset?x=1", "/reset#top", "/"]) {
      expect(() => definePasswordResetRequestEndpoint(requestOptions({ resetPath }))).toThrow(
        "resetPath",
      );
    }
  });

  it("rejects a store that does not declare transactional atomicity", async () => {
    const ctx = makeCtx(),
      handler = makeHandler(
        ctx,
        requestOptions({
          store: () => ({ ...ctx.reset, atomicity: "single-process" }) as never,
        }),
      );
    const response = await handler(
      post("/api/password-reset/request", { email: "mina@example.com" }),
    );
    expect(response.status).toBe(500);
    expect(await ctx.outbox.list()).toEqual([]);
  });
});

describe("password reset endpoint boundaries", () => {
  it("names the endpoint in rate limit declaration errors", () => {
    expect(() =>
      definePasswordResetRequestEndpoint(requestOptions({ rateLimits: [] as never })),
    ).toThrow("password reset request endpoint must declare at least one rate limit");
    expect(() =>
      definePasswordResetRequestEndpoint(requestOptions({ rateLimits: "x" as never })),
    ).toThrow("password reset request endpoint must declare at least one rate limit");
    expect(() =>
      definePasswordResetConfirmEndpoint(confirmOptions({ rateLimits: [] as never })),
    ).toThrow("password reset confirm endpoint must declare at least one rate limit");
    expect(() =>
      definePasswordResetConfirmEndpoint(confirmOptions({ rateLimits: "x" as never })),
    ).toThrow("password reset confirm endpoint must declare at least one rate limit");
    expect(() =>
      definePasswordResetConfirmEndpoint(
        confirmOptions({ passwordPolicy: { maxLength: 1, minLength: 1 } }),
      ),
    ).not.toThrow();
  });

  it("enforces email and token length bounds", async () => {
    const ctx = makeCtx(),
      handler = makeHandler(ctx);
    for (const email of ["ab", `${"a".repeat(251)}@x.co`]) {
      const response = await handler(post("/api/password-reset/request", { email }));
      expect(response.status).toBe(400);
    }
    for (const token of ["", "t".repeat(513)]) {
      const response = await handler(
        post("/api/password-reset/confirm", { password: "new-password", token }),
      );
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.not.toEqual({ error: "invalid_token" });
    }
  });

  it("rate limits by the trimmed lowercased email", async () => {
    const ctx = makeCtx(),
      handler = makeHandler(ctx);
    for (const email of [" Nobody@Example.com ", "nobody@example.com", "NOBODY@EXAMPLE.COM"]) {
      const response = await handler(post("/api/password-reset/request", { email }));
      expect(response.status).toBe(200);
    }
    const blocked = await handler(
      post("/api/password-reset/request", { email: " nobody@example.com" }),
    );
    expect(blocked.status).toBe(429);
  });

  it("counts confirm failures under the default key", async () => {
    const ctx = makeCtx();
    const recorded: string[] = [];
    const recording: RateLimitStore = {
      ...ctx.rateLimitStore,
      record: async (key, options) => {
        recorded.push(key);
        await ctx.rateLimitStore.record(key, options);
      },
    };
    const handler = makeHandler(
      ctx,
      requestOptions(),
      confirmOptions({
        rateLimits: [{ limit: 10, store: () => recording, windowSeconds: 900 }],
      }),
    );
    const response = await handler(
      post("/api/password-reset/confirm", { password: "new-password", token: "missing" }),
    );
    expect(response.status).toBe(400);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.endsWith("password-reset-confirm")).toBe(true);
  });

  it("does not settle until issuing and afterIssue settle", async () => {
    const ctx = makeCtx();
    const issueGate = Promise.withResolvers<undefined>();
    const afterGate = Promise.withResolvers<undefined>();
    const handler = makeHandler(
      ctx,
      requestOptions({
        afterIssue: async () => afterGate.promise,
        store: () => ({
          ...ctx.reset,
          issueReplacingPreviousAndEnqueueingMailAtomically: async (input) => {
            await issueGate.promise;
            await ctx.reset.issueReplacingPreviousAndEnqueueingMailAtomically(input);
          },
        }),
      }),
    );
    let settled = false;
    const pending = handler(
      post("/api/password-reset/request", { email: "mina@example.com" }),
    ).then((value) => {
      settled = true;
      return value;
    });
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(settled).toBe(false);
    issueGate.resolve(undefined);
    await new Promise((resolve) => {
      setTimeout(resolve, 10);
    });
    expect(settled).toBe(false);
    afterGate.resolve(undefined);
    await expect(pending).resolves.toMatchObject({ status: 200 });
  });
});
