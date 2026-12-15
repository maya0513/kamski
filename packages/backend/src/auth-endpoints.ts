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
} from "./endpoints/endpoint.ts";
import type { RateLimitKey, RateLimitKeyInfo, RateLimitedErrors } from "./endpoints/rate-limit.ts";
import type { RateLimitStore } from "@kamski-js/stores";
import type { SessionContext, SessionManager } from "./session.ts";

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface LoginRateLimit<Ctx> {
  key?:
    | "ip"
    | ((email: string, ctx: Readonly<Ctx>, info: RateLimitKeyInfo) => Promise<string> | string)
    | undefined;
  limit: number;
  store: RateLimitStore | ((ctx: Readonly<Ctx>) => RateLimitStore);
  windowSeconds: number;
}

export interface LoginEndpointOptions<
  Ctx,
  Principal,
  SessionData,
  Output,
  Rate extends LoginRateLimit<Ctx> | undefined = undefined,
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
  rateLimit?: Rate;
  session(principal: Principal): SessionData;
  sessions: SessionManager<SessionData>;
}

const loginInput = {
  body: v.object({
    email: v.string({ minLength: 3 }),
    password: v.string({ minLength: 1 }),
  }),
};

type LoginInputSpec = typeof loginInput;

const invalidCredentialsSchema = v.object({ error: v.literal("invalid_credentials") });

export type LoginEndpointErrors<Rate> =
  Rate extends LoginRateLimit<never>
    ? { 401: typeof invalidCredentialsSchema; 429: RateLimitedErrors[429] }
    : { 401: typeof invalidCredentialsSchema };

export function defineLoginEndpoint<Ctx, Principal, SessionData, Output>(
  options: LoginEndpointOptions<Ctx, Principal, SessionData, Output> & {
    rateLimit?: undefined;
  },
): Endpoint<LoginInputSpec, Output, LoginEndpointErrors<undefined>>;
export function defineLoginEndpoint<Ctx, Principal, SessionData, Output>(
  options: LoginEndpointOptions<Ctx, Principal, SessionData, Output, LoginRateLimit<Ctx>> & {
    rateLimit: LoginRateLimit<Ctx>;
  },
): Endpoint<LoginInputSpec, Output, LoginEndpointErrors<LoginRateLimit<Ctx>>>;
export function defineLoginEndpoint<Ctx, Principal, SessionData, Output>(
  options: LoginEndpointOptions<
    Ctx,
    Principal,
    SessionData,
    Output,
    LoginRateLimit<Ctx> | undefined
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
  if (options.rateLimit === undefined) {
    return defineEndpoint(declaration, handler);
  }
  const { rateLimit } = options,
    loginKey = rateLimit.key,
    key: RateLimitKey<LoginInputSpec, Ctx> =
      loginKey === "ip"
        ? "ip"
        : (
            input: InputOf<LoginInputSpec>,
            ctx: Readonly<Ctx>,
            info: RateLimitKeyInfo,
          ): Promise<string> | string =>
            loginKey === undefined
              ? input.body.email.trim().toLowerCase()
              : loginKey(input.body.email, ctx, info);
  return defineEndpoint(
    {
      ...declaration,
      rateLimit: {
        count: "failures" as const,
        key,
        limit: rateLimit.limit,
        resetOnSuccess: true,
        store: rateLimit.store,
        windowSeconds: rateLimit.windowSeconds,
      },
    },
    handler,
  );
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
    throw new TypeError(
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
