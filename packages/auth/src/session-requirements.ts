import {
  defineRequirement,
  type Requirement,
  type RequirementOpenApi,
  type RequirementResult,
} from "@kamski-js/backend";
import { v } from "@kamski-js/validation";

export const SESSION_REQUIREMENT_OPENAPI: RequirementOpenApi = {
  description: "Requires a signed-in session.",
  responses: {
    401: {
      description: "Unauthorized",
      schema: v.object({ error: v.literal("unauthorized") }),
    },
  },
};

export const CSRF_REQUIREMENT_OPENAPI: RequirementOpenApi = {
  description: "Requires the CSRF token header matching the session.",
  headerParameter: { name: "x-csrf-token", required: true },
  responses: {
    403: {
      description: "CSRF verification failed",
      schema: v.object({ error: v.literal("csrf_failed") }),
    },
  },
};

export interface SessionContext<Data> {
  data: Data;
  destroy(): Promise<void>;
  id: string;
}

const owners = new WeakMap<object, symbol>();

export function markSessionRequirement(requirement: object, owner: symbol): void {
  owners.set(requirement, owner);
}

export function assertSessionRequirementInstance(
  requirement: Requirement<unknown, never>,
  owner: symbol,
  subject: string,
): void {
  const actual = owners.get(requirement);
  if (actual === undefined) {
    throw new Error(
      `${subject} does not provide a session capability: declare it with sessionRequirement() on the same session manager instance`,
    );
  }
  if (actual !== owner) {
    throw new Error(
      `${subject} instance mismatch: it is bound to a different session manager instance than the session requirement it must accompany`,
    );
  }
}

export function assertRequirementPair(
  sessionRequirement: Requirement<unknown, never>,
  csrfRequirement: Requirement<unknown, never>,
  subject: string,
): void {
  if (csrfRequirement.dependsOn[0] !== sessionRequirement) {
    throw new Error(
      `${subject} instance mismatch: csrfRequirement must be bound to the declared sessionRequirement from the same session manager instance`,
    );
  }
}

export function buildSessionRequirement<Data, Ctx>(
  cookieName: string,
  resolve: (request: Request, ctx: Ctx) => Promise<RequirementResult<SessionContext<Data>>>,
): Requirement<SessionContext<Data>, Ctx> {
  const requirement = defineRequirement<SessionContext<Data>, Ctx>("session", resolve, {
    openapi: SESSION_REQUIREMENT_OPENAPI,
  });
  return Object.freeze({
    ...requirement,
    kamskiCookieName: cookieName,
    kamskiKind: "session" as const,
  });
}

export function buildCsrfRequirement<Data, Ctx>(
  sessionRequirement: Requirement<SessionContext<Data>, Ctx>,
  csrfCookieName: string,
  resolve: (
    request: Request,
    ctx: Ctx,
    resolved: readonly [SessionContext<Data>],
  ) => Promise<RequirementResult<true>>,
): Requirement<true, Ctx> {
  const requirement = defineRequirement<
    true,
    Ctx,
    readonly [Requirement<SessionContext<Data>, Ctx>]
  >("csrf", resolve, { deps: [sessionRequirement], openapi: CSRF_REQUIREMENT_OPENAPI });
  return Object.freeze({
    ...requirement,
    kamskiCsrfCookieName: csrfCookieName,
    kamskiHeaderName: "x-csrf-token",
    kamskiKind: "csrf" as const,
  });
}
