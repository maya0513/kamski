import {
  absoluteSiteUrl,
  defineEndpoint,
  json,
  type Endpoint,
  type InputOf,
  type RateLimitDeclaration,
  type RateLimitKey,
  type RateLimitKeyInfo,
  type RateLimitMissingIp,
  type RateLimitedErrors,
} from "@kamski-js/backend";
import {
  assertPasswordResetStore,
  createPasswordResetToken,
  hashPasswordResetToken,
  type PasswordResetStore,
  type RateLimitStore,
} from "@kamski-js/stores";
import { v, type Schema } from "@kamski-js/validation";
import { assertRateLimitsOption } from "./rate-limit-options.ts";

interface PasswordResetRateLimitBase<Ctx> {
  limit: number;
  store: RateLimitStore | ((ctx: Readonly<Ctx>) => RateLimitStore);
  windowSeconds: number;
}

export type PasswordResetRequestRateLimit<Ctx> =
  | (PasswordResetRateLimitBase<Ctx> & { key: "ip"; onMissingIp: RateLimitMissingIp })
  | (PasswordResetRateLimitBase<Ctx> & {
      key?:
        | ((email: string, ctx: Readonly<Ctx>, info: RateLimitKeyInfo) => Promise<string> | string)
        | undefined;
      onMissingIp?: never;
    });

export type PasswordResetConfirmRateLimit<Ctx> =
  | (PasswordResetRateLimitBase<Ctx> & { key: "ip"; onMissingIp: RateLimitMissingIp })
  | (PasswordResetRateLimitBase<Ctx> & {
      key?: ((ctx: Readonly<Ctx>, info: RateLimitKeyInfo) => Promise<string> | string) | undefined;
      onMissingIp?: never;
    });

export interface PasswordResetMail {
  body: string;
  subject: string;
}

export interface PasswordResetRequestEndpointOptions<Ctx, User> {
  afterIssue?(ctx: Readonly<Ctx>): Promise<void> | void;
  findUser(
    email: string,
    ctx: Readonly<Ctx>,
  ): Promise<User | null | undefined> | User | null | undefined;
  mail(user: User, link: string): PasswordResetMail;
  now?: (() => number) | undefined;
  path?: string | undefined;
  rateLimits: readonly [
    PasswordResetRequestRateLimit<Ctx>,
    ...PasswordResetRequestRateLimit<Ctx>[],
  ];
  recipient(user: User): string;
  resetPath?: string | undefined;
  site(ctx: Readonly<Ctx>): string | undefined;
  store(ctx: Readonly<Ctx>): PasswordResetStore;
  ttlMs?: number | undefined;
  userId(user: User): string;
}

export interface PasswordPolicy {
  maxLength: number;
  minLength: number;
}

export interface PasswordResetConfirmEndpointOptions<Ctx> {
  hashPassword(password: string, ctx: Readonly<Ctx>): Promise<string>;
  now?: (() => number) | undefined;
  onRedeemed?(
    redeemed: { epoch: number; userId: string },
    ctx: Readonly<Ctx>,
  ): Promise<void> | void;
  passwordPolicy: PasswordPolicy;
  path?: string | undefined;
  rateLimits: readonly [
    PasswordResetConfirmRateLimit<Ctx>,
    ...PasswordResetConfirmRateLimit<Ctx>[],
  ];
  store(ctx: Readonly<Ctx>): PasswordResetStore;
}

const requestInput = {
  body: v.object({ email: v.string({ maxLength: 254, minLength: 3 }) }),
};

type RequestInputSpec = typeof requestInput;

const okSchema = v.object({ ok: v.literal(true) });
const invalidTokenSchema = v.object({ error: v.literal("invalid_token") });

export type PasswordResetRequestEndpointErrors<Ctx> =
  PasswordResetRequestRateLimit<Ctx> extends PasswordResetRequestRateLimit<Ctx>
    ? { 429: RateLimitedErrors[429] }
    : never;
export type PasswordResetConfirmEndpointErrors<Ctx> =
  PasswordResetConfirmRateLimit<Ctx> extends PasswordResetConfirmRateLimit<Ctx>
    ? { 400: typeof invalidTokenSchema; 429: RateLimitedErrors[429] }
    : never;

function assertRateLimitsDeclared(rateLimits: readonly unknown[], subject: string): void {
  if (!Array.isArray(rateLimits) || rateLimits.length === 0) {
    throw new Error(`${subject} must declare at least one rate limit in rateLimits`);
  }
}

function requestRateLimits<Ctx>(
  rateLimits: readonly PasswordResetRequestRateLimit<Ctx>[],
): RateLimitDeclaration<RequestInputSpec, Ctx>[] {
  return rateLimits.map((rateLimit): RateLimitDeclaration<RequestInputSpec, Ctx> => {
    const base = {
      count: "requests" as const,
      limit: rateLimit.limit,
      store: rateLimit.store,
      windowSeconds: rateLimit.windowSeconds,
    };
    if (rateLimit.key === "ip") {
      return { ...base, key: "ip", onMissingIp: rateLimit.onMissingIp };
    }
    const declaredKey = rateLimit.key,
      key: Exclude<RateLimitKey<RequestInputSpec, Ctx>, "ip"> = (
        input: InputOf<RequestInputSpec>,
        ctx: Readonly<Ctx>,
        info: RateLimitKeyInfo,
      ): Promise<string> | string =>
        declaredKey === undefined
          ? input.body.email.trim().toLowerCase()
          : declaredKey(input.body.email, ctx, info);
    return { ...base, key };
  });
}

export function definePasswordResetRequestEndpoint<Ctx, User>(
  options: PasswordResetRequestEndpointOptions<Ctx, User>,
): Endpoint<RequestInputSpec, { ok: true }, PasswordResetRequestEndpointErrors<Ctx>>;
export function definePasswordResetRequestEndpoint<Ctx, User>(
  options: PasswordResetRequestEndpointOptions<Ctx, User>,
): Endpoint<RequestInputSpec, { ok: true }> {
  assertRateLimitsOption(options, "password reset request endpoint");
  assertRateLimitsDeclared(options.rateLimits, "password reset request endpoint");
  const ttlMs = options.ttlMs ?? 30 * 60 * 1000,
    resetPath = options.resetPath ?? "/reset-password";
  if (!Number.isInteger(ttlMs) || ttlMs <= 0) {
    throw new Error("password reset request endpoint ttlMs must be a positive integer");
  }
  if (!/^\/[^/?#][^?#]*$/u.test(resetPath)) {
    throw new Error(
      `password reset request endpoint resetPath must be a site-relative path without a query or fragment, got ${JSON.stringify(resetPath)}`,
    );
  }
  return defineEndpoint(
    {
      auth: "public",
      input: requestInput,
      method: "POST",
      output: okSchema,
      path: options.path ?? "/api/password-reset/request",
      rateLimits: requestRateLimits(options.rateLimits),
    },
    async (input, ctx: Readonly<Ctx>) => {
      const site = options.site(ctx);
      if (site === undefined || site === "") {
        throw new Error(
          "password reset request endpoint requires a site base URL: declare site in kamski.config.ts and pass it through the ctx, or return it from site(ctx)",
        );
      }
      const now = options.now?.() ?? Date.now(),
        token = createPasswordResetToken(),
        tokenHash = await hashPasswordResetToken(token),
        user = await options.findUser(input.body.email, ctx);
      if (user === null || user === undefined) {
        return { ok: true as const };
      }
      const link = absoluteSiteUrl(site, `${resetPath}?token=${token}`),
        mail = options.mail(user, link),
        store = assertPasswordResetStore(options.store(ctx));
      await store.issueReplacingPreviousAndEnqueueingMailAtomically({
        expiresAt: now + ttlMs,
        mail: {
          body: mail.body,
          idempotencyKey: `password-reset:${crypto.randomUUID()}`,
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
        return { ok: true as const };
      }
      return { ok: true as const };
    },
  );
}

function confirmInput(policy: PasswordPolicy): {
  body: Schema<{ password: string; token: string }>;
} {
  return {
    body: v.object({
      password: v.string({ maxLength: policy.maxLength, minLength: policy.minLength }),
      token: v.string({ maxLength: 512, minLength: 1 }),
    }),
  };
}

type ConfirmInputSpec = ReturnType<typeof confirmInput>;

export function definePasswordResetConfirmEndpoint<Ctx>(
  options: PasswordResetConfirmEndpointOptions<Ctx>,
): Endpoint<ConfirmInputSpec, { ok: true }, PasswordResetConfirmEndpointErrors<Ctx>>;
export function definePasswordResetConfirmEndpoint<Ctx>(
  options: PasswordResetConfirmEndpointOptions<Ctx>,
): Endpoint<ConfirmInputSpec, { ok: true }> {
  assertRateLimitsOption(options, "password reset confirm endpoint");
  assertRateLimitsDeclared(options.rateLimits, "password reset confirm endpoint");
  const { maxLength, minLength } = options.passwordPolicy;
  if (
    !Number.isInteger(minLength) ||
    !Number.isInteger(maxLength) ||
    minLength < 1 ||
    maxLength < minLength
  ) {
    throw new Error(
      "password reset confirm endpoint passwordPolicy must declare integer lengths with 1 <= minLength <= maxLength",
    );
  }
  const input = confirmInput(options.passwordPolicy),
    rateLimits = options.rateLimits.map((rateLimit): RateLimitDeclaration<typeof input, Ctx> => {
      const base = {
        count: "failures" as const,
        limit: rateLimit.limit,
        resetOnSuccess: true,
        store: rateLimit.store,
        windowSeconds: rateLimit.windowSeconds,
      };
      if (rateLimit.key === "ip") {
        return { ...base, key: "ip", onMissingIp: rateLimit.onMissingIp };
      }
      const declaredKey = rateLimit.key,
        key: Exclude<RateLimitKey<typeof input, Ctx>, "ip"> = (
          _input: InputOf<typeof input>,
          ctx: Readonly<Ctx>,
          info: RateLimitKeyInfo,
        ): Promise<string> | string =>
          declaredKey === undefined ? "password-reset-confirm" : declaredKey(ctx, info);
      return { ...base, key };
    });
  return defineEndpoint(
    {
      auth: "public",
      errors: { 400: invalidTokenSchema },
      input,
      method: "POST",
      output: okSchema,
      path: options.path ?? "/api/password-reset/confirm",
      rateLimits,
    },
    async (inputValue, ctx: Readonly<Ctx>) => {
      const now = options.now?.() ?? Date.now(),
        tokenHash = await hashPasswordResetToken(inputValue.body.token),
        passwordHash = await options.hashPassword(inputValue.body.password, ctx),
        store = assertPasswordResetStore(options.store(ctx)),
        result = await store.redeemClaimingTokenUpdatingPasswordAndEpochAtomically({
          now,
          passwordHash,
          tokenHash,
        });
      if (result.kind === "invalid") {
        return json(400, { error: "invalid_token" });
      }
      await options.onRedeemed?.({ epoch: result.epoch, userId: result.userId }, ctx);
      return { ok: true as const };
    },
  );
}
