import {
  defineRequirement,
  json,
  type DeclaredEndpoint,
  type EmptyDeclaration,
  type RateLimitDeclaration,
  type Requirement,
} from "@kamski-js/backend";
import { v, type Schema } from "@kamski-js/validation";
import {
  assertNoSingularRateLimit,
  defineAuthEndpoint,
  toRateLimitDeclarations,
  type AuthRateLimitOptions,
} from "./rate-limit-options.ts";
import { assertRequirementPair, type SessionContext } from "./session-requirements.ts";
import type { SessionManager } from "./session.ts";

export type LoginRateLimitKey = "ip" | ((email: string) => Promise<string> | string);

export interface LoginEndpointOptions<Ctx, Principal, Data, Output> {
  authenticate(
    credentials: { email: string; password: string },
    ctx: Readonly<Ctx>,
  ): Promise<Principal | null> | Principal | null;
  onFailure?(email: string, ctx: Readonly<Ctx>): Promise<void> | void;
  onSuccess?(email: string, principal: Principal, ctx: Readonly<Ctx>): Promise<void> | void;
  output: Schema<Output>;
  path?: string | undefined;
  present(principal: Principal): Output;
  rateLimits?: readonly AuthRateLimitOptions<Ctx, LoginRateLimitKey>[] | undefined;
  session(principal: Principal): Data;
  sessions: SessionManager<Data, Ctx, boolean>;
}

const loginErrors = {
  401: v.object({ error: v.literal("invalid_credentials") }),
};

const loginInput = {
  body: v.object({
    email: v.email(),
    password: v.string({ maxLength: 1024, minLength: 1 }),
  }),
};

export type LoginEndpoint<Ctx, Output> = DeclaredEndpoint<
  typeof loginInput,
  Output,
  Ctx,
  {
    errors: typeof loginErrors;
    rateLimits: readonly RateLimitDeclaration<typeof loginInput, Ctx>[];
  },
  "POST",
  EmptyDeclaration
>;

export function defineLoginEndpoint<Ctx, Principal, Data, Output>(
  options: LoginEndpointOptions<Ctx, Principal, Data, Output>,
): LoginEndpoint<Ctx, Output> {
  assertNoSingularRateLimit("login endpoint", options);
  const requestRequirement = defineRequirement<Request, Ctx>("login-request", async (request) => ({
      ok: true,
      value: request,
    })),
    rateLimits = toRateLimitDeclarations<typeof loginInput, Ctx, LoginRateLimitKey>(
      options.rateLimits,
      {
        count: "failures",
        defaultIsSession: false,
        defaultKey: (input) =>
          (input as { body: { email: string } }).body.email.trim().toLowerCase(),
        keyFunction:
          (key): ((input: never) => Promise<string>) =>
          async (input) =>
            key((input as { body: { email: string } }).body.email),
        resetOnSuccess: true,
      },
    );
  return defineAuthEndpoint(
    {
      auth: { requires: [requestRequirement] },
      errors: loginErrors,
      input: loginInput,
      invalidates: [],
      method: "POST",
      output: options.output,
      path: options.path ?? "/api/login",
      rateLimits,
    },
    async (
      input: { body: { email: string; password: string } },
      ctx: Readonly<Ctx>,
      [request]: [Request],
    ) => {
      const principal = await options.authenticate(input.body, ctx);
      if (principal === null) {
        await options.onFailure?.(input.body.email, ctx);
        return json(401, { error: "invalid_credentials" });
      }
      const presented = await options.sessions.destroyPresentedSession(request),
        created = await options.sessions.createSession(options.session(principal));
      await options.onSuccess?.(input.body.email, principal, ctx);
      const response = json(200, options.present(principal));
      if (presented !== null) {
        response.headers.append("set-cookie", presented.setCookie);
        response.headers.append("set-cookie", presented.csrfSetCookie);
      }
      response.headers.append("set-cookie", created.setCookie);
      response.headers.append("set-cookie", created.csrfSetCookie);
      return response;
    },
  ) as LoginEndpoint<Ctx, Output>;
}

export interface LogoutEndpointOptions<Ctx, Data> {
  csrfRequirement: Requirement<true, Ctx>;
  onLogout?(session: SessionContext<Data>, ctx: Readonly<Ctx>): Promise<void> | void;
  path?: string | undefined;
  sessionRequirement: Requirement<SessionContext<Data>, Ctx>;
}

export type LogoutEndpoint<Ctx> = DeclaredEndpoint<
  EmptyDeclaration,
  { ok: boolean },
  Ctx,
  { errors: EmptyDeclaration },
  "POST",
  EmptyDeclaration
>;

export function defineLogoutEndpoint<Ctx, Data>(
  options: LogoutEndpointOptions<Ctx, Data>,
): LogoutEndpoint<Ctx> {
  assertRequirementPair(options.sessionRequirement, options.csrfRequirement, "logout endpoint");
  return defineAuthEndpoint(
    {
      auth: { requires: [options.sessionRequirement, options.csrfRequirement] },
      invalidates: [],
      method: "POST",
      output: v.object({ ok: v.boolean() }),
      path: options.path ?? "/api/logout",
    },
    async (_input: unknown, ctx: Readonly<Ctx>, [session]: [SessionContext<Data>]) => {
      try {
        await options.onLogout?.(session, ctx);
      } finally {
        await session.destroy();
      }
      return { ok: true };
    },
  ) as LogoutEndpoint<Ctx>;
}

export interface RoleRequirementOptions<Data> {
  minimum: string;
  order: readonly string[];
  roleOf(session: SessionContext<Data>): string;
}

export function defineRoleRequirement<Data, Ctx>(
  sessionRequirement: Requirement<SessionContext<Data>, Ctx>,
  options: RoleRequirementOptions<Data>,
): Requirement<SessionContext<Data>, Ctx> {
  if (sessionRequirement.kamskiKind !== "session") {
    throw new Error(
      "role requirement session dependency does not provide a session capability: declare it with sessionRequirement() on a session manager instance",
    );
  }
  const minimumIndex = options.order.indexOf(options.minimum);
  if (minimumIndex === -1 || new Set(options.order).size !== options.order.length) {
    throw new Error("role order must list each role once and include the minimum role");
  }
  const order = [...options.order];
  return defineRequirement<
    SessionContext<Data>,
    Ctx,
    readonly [Requirement<SessionContext<Data>, Ctx>]
  >(
    `role:${options.minimum}`,
    async (_request, _ctx, [session]) => {
      const roleIndex = order.indexOf(options.roleOf(session));
      if (roleIndex === -1 || roleIndex < minimumIndex) {
        return { ok: false, response: json(403, { error: "forbidden" }) };
      }
      return { ok: true, value: session };
    },
    {
      deps: [sessionRequirement],
      openapi: {
        description: `Requires the ${options.minimum} role or above.`,
        responses: {
          403: {
            description: "Forbidden",
            schema: v.object({ error: v.literal("forbidden") }),
          },
        },
      },
    },
  );
}
