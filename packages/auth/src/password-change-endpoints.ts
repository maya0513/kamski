import { json, type Endpoint, type Requirement } from "@kamski-js/backend";
import { assertPasswordChangeStore, type PasswordChangeStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import {
  assertPasswordPolicy,
  assertRateLimits,
  defineAuthEndpoint,
  toRateLimitDeclarations,
  type AuthRateLimitOptions,
  type PasswordPolicy,
} from "./rate-limit-options.ts";
import { assertRequirementPair, type SessionContext } from "./session-requirements.ts";

export type PasswordChangeRateLimitKey<Ctx> =
  | "ip"
  | "session"
  | ((ctx: Readonly<Ctx>) => Promise<string> | string);

export interface PasswordChangeEndpointOptions<Ctx, Data> {
  csrfRequirement: Requirement<true, Ctx>;
  hashPassword(password: string): Promise<string> | string;
  now?: (() => number) | undefined;
  onChanged?(
    changed: { epoch: number; userId: string },
    session: SessionContext<Data>,
    ctx: Readonly<Ctx>,
  ): Promise<void> | void;
  passwordPolicy: PasswordPolicy;
  path?: string | undefined;
  rateLimits: readonly AuthRateLimitOptions<Ctx, PasswordChangeRateLimitKey<Ctx>>[];
  sessionRequirement: Requirement<SessionContext<Data>, Ctx>;
  store(ctx: Readonly<Ctx>): PasswordChangeStore;
  userId(session: SessionContext<Data>): string;
  verifyCurrentPassword(
    userId: string,
    password: string,
    ctx: Readonly<Ctx>,
  ):
    | Promise<{ expectedPasswordHash: string | null } | null>
    | { expectedPasswordHash: string | null }
    | null;
}

export function definePasswordChangeEndpoint<Ctx, Data>(
  options: PasswordChangeEndpointOptions<Ctx, Data>,
): Endpoint {
  assertRateLimits("password change endpoint", options);
  assertRequirementPair(
    options.sessionRequirement,
    options.csrfRequirement,
    "password change endpoint",
  );
  const policy = assertPasswordPolicy("password change endpoint", options.passwordPolicy),
    input = {
      body: v.object({
        currentPassword: v.string({ maxLength: policy.maxLength, minLength: 1 }),
        newPassword: v.string({ maxLength: policy.maxLength, minLength: policy.minLength }),
      }),
    },
    rateLimits = toRateLimitDeclarations<typeof input, Ctx, PasswordChangeRateLimitKey<Ctx>>(
      options.rateLimits,
      {
        count: "failures",
        defaultIsSession: true,
        keyFunction:
          (key): ((_input: never, ctx: Readonly<Ctx>) => Promise<string>) =>
          async (_input, ctx) =>
            key(ctx),
        resetOnSuccess: true,
      },
    );
  return defineAuthEndpoint(
    {
      auth: { requires: [options.sessionRequirement, options.csrfRequirement] },
      errors: {
        400: v.object({ error: v.literal("invalid_current_password") }),
      },
      input,
      invalidates: [],
      method: "POST",
      output: v.object({ ok: v.boolean() }),
      path: options.path ?? "/api/password-change",
      rateLimits,
    },
    async (
      value: { body: { currentPassword: string; newPassword: string } },
      ctx: Readonly<Ctx>,
      [session]: [SessionContext<Data>],
    ) => {
      const userId = options.userId(session);
      if (typeof userId !== "string" || userId === "") {
        throw new Error(
          "password change endpoint userId(session) must return the signed-in user's non-empty id",
        );
      }
      const verified = await options.verifyCurrentPassword(userId, value.body.currentPassword, ctx);
      if (verified === null) {
        return json(400, { error: "invalid_current_password" });
      }
      const expected = verified.expectedPasswordHash;
      if (expected !== null && (typeof expected !== "string" || expected === "")) {
        throw new Error(
          "password change endpoint verifyCurrentPassword must return null when the current password does not match, or { expectedPasswordHash } with the stored hash, or null expectedPasswordHash when no credential row exists yet",
        );
      }
      const store = assertPasswordChangeStore(options.store(ctx)),
        result = await store.changePasswordUpdatingEpochAndInvalidatingResetTokensAtomically({
          expectedPasswordHash: expected,
          now: options.now?.() ?? Date.now(),
          passwordHash: await options.hashPassword(value.body.newPassword),
          userId,
        });
      if (result.kind === "conflict") {
        return json(400, { error: "invalid_current_password" });
      }
      await options.onChanged?.({ epoch: result.epoch, userId: result.userId }, session, ctx);
      return { ok: true };
    },
  );
}
