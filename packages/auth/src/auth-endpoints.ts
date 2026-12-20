import { v, type Schema } from "@kamski-js/validation";
import {
  defineEndpoint,
  defineRequirement,
  json,
  withResponse,
  type Endpoint,
  type InputOf,
  type InputSpec,
  type Requirement,
  type RateLimitDeclaration,
  type RateLimitKey,
  type RateLimitKeyInfo,
  type RateLimitMissingIp,
  type RateLimitedErrors,
} from "@kamski-js/backend";
import { assertRateLimitsOption } from "./rate-limit-options.ts";

import type { RateLimitStore } from "@kamski-js/stores";
import type { SessionContext, SessionManager } from "./session.ts";

export interface LoginCredentials {
  email: string;
  password: string;
}

interface LoginRateLimitBase<Ctx> {
  limit: number;
  store: RateLimitStore | ((ctx: Readonly<Ctx>) => RateLimitStore);
  windowSeconds: number;
}

export type LoginRateLimit<Ctx> =
  | (LoginRateLimitBase<Ctx> & { key: "ip"; onMissingIp: RateLimitMissingIp })
  | (LoginRateLimitBase<Ctx> & {
      key?:
        | ((email: string, ctx: Readonly<Ctx>, info: RateLimitKeyInfo) => Promise<string> | string)
        | undefined;
      onMissingIp?: never;
    });

export interface LoginEndpointOptions<
  Ctx,
  Principal,
  SessionData,
  Output,
  Rate extends readonly LoginRateLimit<Ctx>[] | undefined = undefined,
> {
  authenticate(
    credentials: LoginCredentials,
    ctx: Readonly<Ctx>,
  ): Promise<Principal | null> | Principal | null;
  onFailure?(email: string, ctx: Readonly<Ctx>): Promise<void> | void;
  onSuccess?(email: string, principal: Principal, ctx: Readonly<Ctx>): Promise<void> | void;
  output: Schema<Output>;
  path?: string;
  present(principal: Principal): Output;
  rateLimits?: Rate;
  session(principal: Principal): SessionData;
  sessions: SessionManager<SessionData>;
}

const loginInput = {
  body: v.object({
    email: v.email(),
    password: v.string({ minLength: 1 }),
  }),
};

type LoginInputSpec = typeof loginInput;

const invalidCredentialsSchema = v.object({ error: v.literal("invalid_credentials") });

export type LoginEndpointErrors<Rate> = Rate extends readonly LoginRateLimit<never>[]
  ? { 401: typeof invalidCredentialsSchema; 429: RateLimitedErrors[429] }
  : { 401: typeof invalidCredentialsSchema };

export function defineLoginEndpoint<Ctx, Principal, SessionData, Output>(
  options: LoginEndpointOptions<Ctx, Principal, SessionData, Output> & {
    rateLimits?: undefined;
  },
): Endpoint<LoginInputSpec, Output, LoginEndpointErrors<undefined>>;
export function defineLoginEndpoint<Ctx, Principal, SessionData, Output>(
  options: LoginEndpointOptions<
    Ctx,
    Principal,
    SessionData,
    Output,
    readonly LoginRateLimit<Ctx>[]
  > & {
    rateLimits: readonly LoginRateLimit<Ctx>[];
  },
): Endpoint<LoginInputSpec, Output, LoginEndpointErrors<readonly LoginRateLimit<Ctx>[]>>;
export function defineLoginEndpoint<Ctx, Principal, SessionData, Output>(
  options: LoginEndpointOptions<
    Ctx,
    Principal,
    SessionData,
    Output,
    readonly LoginRateLimit<Ctx>[] | undefined
  >,
): Endpoint<LoginInputSpec, Output> {
  const handler = async (
    input: InputOf<LoginInputSpec>,
    ctx: Readonly<Ctx>,
  ): Promise<Output | Response | ReturnType<typeof withResponse<Output>>> => {
    const { email, password } = input.body,
      principal = await options.authenticate({ email, password }, ctx);
    if (principal === null) {
      await options.onFailure?.(email, ctx);
      return json(401, { error: "invalid_credentials" });
    }
    await options.onSuccess?.(email, principal, ctx);
    const { csrfSetCookie, setCookie } = await options.sessions.createSession(
      options.session(principal),
    );
    return withResponse(options.present(principal), {
      setCookie: [setCookie, csrfSetCookie],
    });
  };
  const declaration = {
    auth: "public" as const,
    errors: { 401: invalidCredentialsSchema },
    input: loginInput,
    method: "POST" as const,
    output: options.output,
    path: options.path ?? "/api/login",
  };
  assertRateLimitsOption(options, "login endpoint");
  if (options.rateLimits === undefined) {
    return defineEndpoint(declaration, handler);
  }
  const rateLimits = options.rateLimits.map(
    (rateLimit): RateLimitDeclaration<LoginInputSpec, Ctx> => {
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
      const loginKey = rateLimit.key,
        key: Exclude<RateLimitKey<LoginInputSpec, Ctx>, "ip"> = (
          input: InputOf<LoginInputSpec>,
          ctx: Readonly<Ctx>,
          info: RateLimitKeyInfo,
        ): Promise<string> | string =>
          loginKey === undefined
            ? input.body.email.trim().toLowerCase()
            : loginKey(input.body.email, ctx, info);
      return { ...base, key };
    },
  );
  return defineEndpoint({ ...declaration, rateLimits }, handler);
}

export interface LogoutEndpointOptions<Ctx, SessionData> {
  csrfRequirement: Requirement<true, unknown>;
  onLogout?(session: SessionContext<SessionData>, ctx: Readonly<Ctx>): Promise<void> | void;
  path?: string;
  sessionRequirement: Requirement<SessionContext<SessionData>, unknown>;
}

export function defineLogoutEndpoint<Ctx, SessionData>(
  options: LogoutEndpointOptions<Ctx, SessionData>,
): Endpoint<InputSpec, { ok: true }> {
  return defineEndpoint(
    {
      auth: { requires: [options.sessionRequirement, options.csrfRequirement] },
      method: "POST",
      output: v.object({ ok: v.literal(true) }),
      path: options.path ?? "/api/logout",
    },
    async (_input, ctx: Readonly<Ctx>, [session]) => {
      await options.onLogout?.(session, ctx);
      await session.destroy();
      return { ok: true as const };
    },
  );
}

export interface RoleRequirementOptions<SessionData, Role extends string> {
  minimum: Role;
  order: readonly Role[];
  roleOf(session: SessionContext<SessionData>): Role;
}

export function defineRoleRequirement<SessionData, Role extends string>(
  sessionRequirement: Requirement<SessionContext<SessionData>, unknown>,
  options: RoleRequirementOptions<SessionData, Role>,
): Requirement<SessionContext<SessionData>, unknown> {
  const minimumRank = options.order.indexOf(options.minimum);
  if (minimumRank === -1 || new Set(options.order).size !== options.order.length) {
    throw new Error(
      `role order must list each role once and include the minimum role ${JSON.stringify(options.minimum)}`,
    );
  }
  return defineRequirement(
    `role:${options.minimum}`,
    (_request, _ctx, [session]) => {
      if (options.order.indexOf(options.roleOf(session)) < minimumRank) {
        return { ok: false, response: json(403, { error: "forbidden" }) };
      }
      return { ok: true, value: session };
    },
    {
      deps: [sessionRequirement],
      openapi: {
        description: `Requires the ${options.minimum} role or above.`,
        responses: { 403: v.object({ error: v.literal("forbidden") }) },
      },
    },
  );
}
