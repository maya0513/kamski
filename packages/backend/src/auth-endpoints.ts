import { v, type Schema } from "@kamski-js/core";
import {
  defineEndpoint,
  defineRequirement,
  json,
  withResponse,
  type DeclaredResponses,
  type Endpoint,
  type InputSpec,
  type Requirement,
} from "./endpoints/endpoint.ts";
import type { SessionContext, SessionManager } from "./session.ts";

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface LoginRateLimit<Ctx> {
  check(email: string, ctx: Readonly<Ctx>): Promise<number> | number;
  recordFailure(email: string, ctx: Readonly<Ctx>): Promise<void> | void;
  recordSuccess(email: string, ctx: Readonly<Ctx>): Promise<void> | void;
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

const invalidCredentialsSchema = v.object({ error: v.literal("invalid_credentials") }),
  rateLimitedSchema = v.object({ error: v.literal("rate_limited") });

export type LoginEndpointErrors<Rate> =
  Rate extends LoginRateLimit<never>
    ? {
        401: typeof invalidCredentialsSchema;
        429: {
          description: string;
          headers: {
            "retry-after": { description: string; required: true };
          };
          schema: typeof rateLimitedSchema;
        };
      }
    : { 401: typeof invalidCredentialsSchema };

function loginErrors<Ctx, Rate extends LoginRateLimit<Ctx> | undefined>(
  rateLimit: Rate,
): LoginEndpointErrors<Rate>;
function loginErrors(rateLimit: LoginRateLimit<unknown> | undefined): DeclaredResponses {
  if (rateLimit === undefined) {
    return { 401: invalidCredentialsSchema };
  }
  return {
    401: invalidCredentialsSchema,
    429: {
      description: "Too many sign-in attempts.",
      headers: {
        "retry-after": { description: "Seconds to wait before retrying.", required: true },
      },
      schema: rateLimitedSchema,
    },
  };
}

export function defineLoginEndpoint<Ctx, Principal, SessionData, Output>(
  options: LoginEndpointOptions<Ctx, Principal, SessionData, Output>,
): Endpoint<LoginInputSpec, Output, LoginEndpointErrors<undefined>>;
export function defineLoginEndpoint<
  Ctx,
  Principal,
  SessionData,
  Output,
  Rate extends LoginRateLimit<Ctx>,
>(
  options: LoginEndpointOptions<Ctx, Principal, SessionData, Output, Rate> & {
    rateLimit: Rate;
  },
): Endpoint<LoginInputSpec, Output, LoginEndpointErrors<Rate>>;
export function defineLoginEndpoint<Ctx, Principal, SessionData, Output>(
  options: LoginEndpointOptions<
    Ctx,
    Principal,
    SessionData,
    Output,
    LoginRateLimit<Ctx> | undefined
  >,
): Endpoint<LoginInputSpec, Output> {
  return defineEndpoint(
    {
      auth: "public",
      errors: loginErrors(options.rateLimit),
      input: loginInput,
      method: "POST",
      output: options.output,
      path: options.path ?? "/api/login",
    },
    async (input, ctx: Readonly<Ctx>) => {
      const { email, password } = input.body;
      const retryAfterSeconds = (await options.rateLimit?.check(email, ctx)) ?? 0;
      if (retryAfterSeconds > 0) {
        return Response.json(
          { error: "rate_limited" },
          { headers: { "retry-after": String(retryAfterSeconds) }, status: 429 },
        );
      }
      const principal = await options.authenticate({ email, password }, ctx);
      if (principal === null) {
        await options.rateLimit?.recordFailure(email, ctx);
        await options.onFailure?.(email, ctx);
        return json(401, { error: "invalid_credentials" });
      }
      await options.rateLimit?.recordSuccess(email, ctx);
      await options.onSuccess?.(email, principal, ctx);
      const { csrfSetCookie, setCookie } = await options.sessions.createSession(
        options.session(principal),
      );
      return withResponse(options.present(principal), {
        setCookie: [setCookie, csrfSetCookie],
      });
    },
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
