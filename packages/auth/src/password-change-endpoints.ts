import {
  defineEndpoint,
  json,
  type Endpoint,
  type InputOf,
  type RateLimitKeyInfo,
  type RateLimitedErrors,
  type Requirement,
} from "@kamski-js/backend";
import { assertPasswordChangeStore, type PasswordChangeStore } from "@kamski-js/stores";
import { v, type Schema } from "@kamski-js/validation";
import type { PasswordPolicy } from "./password-reset-endpoints.ts";
import {
  assertRateLimitsOption,
  authRateLimitDeclarations,
  type AuthRateLimit,
} from "./rate-limit-options.ts";
import type { SessionContext } from "./session.ts";

type PasswordChangeRateLimitKey<Ctx> = (
  ctx: Readonly<Ctx>,
  info: RateLimitKeyInfo,
) => Promise<string> | string;

export type PasswordChangeRateLimit<Ctx> = AuthRateLimit<Ctx, PasswordChangeRateLimitKey<Ctx>>;

export interface PasswordChangeEndpointOptions<Ctx, SessionData> {
  csrfRequirement: Requirement<true, Ctx>;
  hashPassword(password: string, ctx: Readonly<Ctx>): Promise<string>;
  now?: (() => number) | undefined;
  onChanged?(
    changed: { epoch: number; userId: string },
    session: SessionContext<SessionData>,
    ctx: Readonly<Ctx>,
  ): Promise<void> | void;
  passwordPolicy: PasswordPolicy;
  path?: string | undefined;
  rateLimits: readonly [PasswordChangeRateLimit<Ctx>, ...PasswordChangeRateLimit<Ctx>[]];
  sessionRequirement: Requirement<SessionContext<SessionData>, Ctx>;
  store(ctx: Readonly<Ctx>): PasswordChangeStore;
  userId(session: SessionContext<SessionData>): string;
  verifyCurrentPassword(
    userId: string,
    password: string,
    ctx: Readonly<Ctx>,
  ): Promise<{ expectedPasswordHash: string | null } | null>;
}

function changeInput(policy: PasswordPolicy): {
  body: Schema<{ currentPassword: string; newPassword: string }>;
} {
  return {
    body: v.object({
      currentPassword: v.string({ maxLength: policy.maxLength, minLength: 1 }),
      newPassword: v.string({ maxLength: policy.maxLength, minLength: policy.minLength }),
    }),
  };
}

type ChangeInputSpec = ReturnType<typeof changeInput>;

const okSchema = v.object({ ok: v.literal(true) });
const invalidCurrentPasswordSchema = v.object({
  error: v.literal("invalid_current_password"),
});

export type PasswordChangeEndpointErrors<Ctx> =
  PasswordChangeRateLimit<Ctx> extends PasswordChangeRateLimit<Ctx>
    ? { 400: typeof invalidCurrentPasswordSchema; 429: RateLimitedErrors[429] }
    : never;

export function definePasswordChangeEndpoint<Ctx, SessionData>(
  options: PasswordChangeEndpointOptions<Ctx, SessionData>,
): Endpoint<ChangeInputSpec, { ok: true }, PasswordChangeEndpointErrors<Ctx>>;
export function definePasswordChangeEndpoint<Ctx, SessionData>(
  options: PasswordChangeEndpointOptions<Ctx, SessionData>,
): Endpoint<ChangeInputSpec, { ok: true }> {
  assertRateLimitsOption(options, "password change endpoint");
  if (!Array.isArray(options.rateLimits) || options.rateLimits.length === 0) {
    throw new Error("password change endpoint must declare at least one rate limit in rateLimits");
  }
  const { maxLength, minLength } = options.passwordPolicy;
  if (
    !Number.isInteger(minLength) ||
    !Number.isInteger(maxLength) ||
    minLength < 1 ||
    maxLength < minLength
  ) {
    throw new Error(
      "password change endpoint passwordPolicy must declare integer lengths with 1 <= minLength <= maxLength",
    );
  }
  const input = changeInput(options.passwordPolicy),
    rateLimits = authRateLimitDeclarations<typeof input, Ctx, PasswordChangeRateLimitKey<Ctx>>({
      count: "failures",
      keyFor: (rateLimit) => {
        const declaredKey = rateLimit.key;
        return declaredKey === undefined
          ? "session"
          : (
              _input: InputOf<typeof input>,
              ctx: Readonly<Ctx>,
              info: RateLimitKeyInfo,
            ): Promise<string> | string => declaredKey(ctx, info);
      },
      rateLimits: options.rateLimits,
      resetOnSuccess: true,
    });
  return defineEndpoint(
    {
      auth: { requires: [options.sessionRequirement, options.csrfRequirement] },
      errors: { 400: invalidCurrentPasswordSchema },
      input,
      method: "POST",
      output: okSchema,
      path: options.path ?? "/api/password-change",
      rateLimits,
    },
    async (inputValue, ctx: Readonly<Ctx>, [session]) => {
      const userId = options.userId(session);
      if (typeof userId !== "string" || userId.length === 0) {
        throw new Error(
          "password change endpoint userId(session) must return the signed-in user's non-empty id",
        );
      }
      const verified = await options.verifyCurrentPassword(
        userId,
        inputValue.body.currentPassword,
        ctx,
      );
      if (!verified) {
        return json(400, { error: "invalid_current_password" });
      }
      const { expectedPasswordHash } = verified;
      if (
        expectedPasswordHash !== null &&
        (typeof expectedPasswordHash !== "string" || expectedPasswordHash.length === 0)
      ) {
        throw new Error(
          "password change endpoint verifyCurrentPassword must return null when the current password does not match, or { expectedPasswordHash } with the stored hash, or null expectedPasswordHash when no credential row exists yet",
        );
      }
      const passwordHash = await options.hashPassword(inputValue.body.newPassword, ctx),
        store = assertPasswordChangeStore(options.store(ctx)),
        result = await store.changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically({
          expectedPasswordHash,
          now: options.now?.() ?? Date.now(),
          passwordHash,
          userId,
        });
      if (result.kind === "conflict") {
        return json(400, { error: "invalid_current_password" });
      }
      await options.onChanged?.({ epoch: result.epoch, userId: result.userId }, session, ctx);
      return { ok: true as const };
    },
  );
}
