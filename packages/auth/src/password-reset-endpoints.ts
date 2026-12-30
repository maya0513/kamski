import { json, type Endpoint } from "@kamski-js/backend";
import { absoluteSiteUrl } from "@kamski-js/core";
import {
  assertPasswordResetStore,
  createPasswordResetToken,
  hashPasswordResetToken,
  type PasswordResetStore,
} from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import {
  assertPasswordPolicy,
  assertRateLimits,
  defineAuthEndpoint,
  toRateLimitDeclarations,
  type AuthRateLimitOptions,
  type PasswordPolicy,
} from "./rate-limit-options.ts";

export type PasswordResetRequestRateLimitKey = "ip" | ((email: string) => Promise<string> | string);

export interface PasswordResetRequestEndpointOptions<Ctx, User> {
  afterIssue?(ctx: Readonly<Ctx>): Promise<void> | void;
  findUser(
    email: string,
    ctx: Readonly<Ctx>,
  ): Promise<User | null | undefined> | User | null | undefined;
  mail(user: User, link: string): { body: string; html?: string; subject: string };
  now?: (() => number) | undefined;
  path?: string | undefined;
  rateLimits: readonly AuthRateLimitOptions<Ctx, PasswordResetRequestRateLimitKey>[];
  recipient(user: User): string;
  resetPath?: string | undefined;
  site(ctx: Readonly<Ctx>): string | undefined;
  store(ctx: Readonly<Ctx>): PasswordResetStore;
  ttlMs?: number | undefined;
  userId(user: User): string;
}

export type PasswordResetConfirmRateLimitKey = "ip" | (() => Promise<string> | string);

export interface PasswordResetConfirmEndpointOptions<Ctx> {
  hashPassword(password: string): Promise<string> | string;
  now?: (() => number) | undefined;
  onRedeemed?(
    redeemed: { epoch: number; userId: string },
    ctx: Readonly<Ctx>,
  ): Promise<void> | void;
  passwordPolicy: PasswordPolicy;
  path?: string | undefined;
  rateLimits: readonly AuthRateLimitOptions<Ctx, PasswordResetConfirmRateLimitKey>[];
  store(ctx: Readonly<Ctx>): PasswordResetStore;
}

const okOutput = v.object({ ok: v.boolean() });

function assertResetPath(resetPath: string): string {
  if (
    !resetPath.startsWith("/") ||
    resetPath.startsWith("//") ||
    resetPath === "/" ||
    resetPath.includes("?") ||
    resetPath.includes("#") ||
    resetPath.includes("\\") ||
    /\s/u.test(resetPath)
  ) {
    throw new Error(
      "password reset request endpoint resetPath must be a same-origin path without a query or fragment",
    );
  }
  return resetPath;
}

export function definePasswordResetRequestEndpoint<Ctx, User>(
  options: PasswordResetRequestEndpointOptions<Ctx, User>,
): Endpoint {
  assertRateLimits("password reset request endpoint", options);
  const ttlMs = options.ttlMs ?? 30 * 60 * 1000;
  if (!Number.isInteger(ttlMs) || ttlMs <= 0) {
    throw new Error("password reset request endpoint ttlMs must be a positive integer");
  }
  const resetPath = assertResetPath(options.resetPath ?? "/reset-password"),
    input = {
      body: v.object({ email: v.string({ maxLength: 254, minLength: 3 }) }),
    },
    rateLimits = toRateLimitDeclarations<typeof input, Ctx, PasswordResetRequestRateLimitKey>(
      options.rateLimits,
      {
        count: "requests",
        defaultIsSession: false,
        defaultKey: (value) =>
          (value as { body: { email: string } }).body.email.trim().toLowerCase(),
        keyFunction:
          (key): ((value: never) => Promise<string>) =>
          async (value) =>
            key((value as { body: { email: string } }).body.email),
        resetOnSuccess: false,
      },
    );
  return defineAuthEndpoint(
    {
      auth: "public",
      input,
      invalidates: [],
      method: "POST",
      output: okOutput,
      path: options.path ?? "/api/password-reset/request",
      rateLimits,
    },
    async (value: { body: { email: string } }, ctx: Readonly<Ctx>) => {
      const site = options.site(ctx);
      if (site === undefined || site === "") {
        throw new Error(
          "password reset request endpoint requires a site base URL: declare site(ctx) returning the app origin so reset links are never built from the request host",
        );
      }
      const user = await options.findUser(value.body.email, ctx);
      if (user === null || user === undefined) {
        return { ok: true };
      }
      const store = assertPasswordResetStore(options.store(ctx)),
        token = createPasswordResetToken(),
        tokenHash = await hashPasswordResetToken(token),
        link = absoluteSiteUrl(site, `${resetPath}?token=${token}`),
        mail = options.mail(user, link),
        now = options.now?.() ?? Date.now();
      await store.issueReplacingPreviousAndEnqueueingMailAtomically({
        expiresAt: now + ttlMs,
        mail: {
          body: mail.body,
          ...(mail.html === undefined ? {} : { html: mail.html }),
          idempotencyKey: `password-reset:${tokenHash}`,
          recipient: options.recipient(user),
          subject: mail.subject,
        },
        now,
        tokenHash,
        userId: options.userId(user),
      });
      try {
        await options.afterIssue?.(ctx);
      } catch {
        return { ok: true };
      }
      return { ok: true };
    },
  );
}

export function definePasswordResetConfirmEndpoint<Ctx>(
  options: PasswordResetConfirmEndpointOptions<Ctx>,
): Endpoint {
  assertRateLimits("password reset confirm endpoint", options);
  const policy = assertPasswordPolicy("password reset confirm endpoint", options.passwordPolicy),
    input = {
      body: v.object({
        password: v.string({ maxLength: policy.maxLength, minLength: policy.minLength }),
        token: v.string({ maxLength: 512, minLength: 1 }),
      }),
    },
    rateLimits = toRateLimitDeclarations<typeof input, Ctx, PasswordResetConfirmRateLimitKey>(
      options.rateLimits,
      {
        count: "failures",
        defaultIsSession: false,
        defaultKey: () => "password-reset-confirm",
        keyFunction:
          (key): (() => Promise<string>) =>
          async () =>
            key(),
        resetOnSuccess: true,
      },
    );
  return defineAuthEndpoint(
    {
      auth: "public",
      errors: {
        400: v.object({ error: v.literal("invalid_token") }),
      },
      input,
      invalidates: [],
      method: "POST",
      output: okOutput,
      path: options.path ?? "/api/password-reset/confirm",
      rateLimits,
    },
    async (value: { body: { password: string; token: string } }, ctx: Readonly<Ctx>) => {
      const store = assertPasswordResetStore(options.store(ctx)),
        passwordHash = await options.hashPassword(value.body.password),
        result = await store.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
          now: options.now?.() ?? Date.now(),
          passwordHash,
          tokenHash: await hashPasswordResetToken(value.body.token),
        });
      if (result.kind === "invalid") {
        return json(400, { error: "invalid_token" });
      }
      await options.onRedeemed?.({ epoch: result.epoch, userId: result.userId }, ctx);
      return { ok: true };
    },
  );
}
