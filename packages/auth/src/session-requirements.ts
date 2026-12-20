import { v } from "@kamski-js/validation";
import {
  json,
  defineRequirement,
  type Requirement,
  type RequirementOpenApi,
  type RequirementResult,
} from "@kamski-js/backend";
import { originAllowed, queueResponseSetCookie } from "@kamski-js/core/internal";
import { CSRF_TOKEN_HEADER, type SessionCookiePair } from "./session-cookies.ts";
import type { Session, SessionContext } from "./session.ts";

export const CSRF_REQUIREMENT_OPENAPI: RequirementOpenApi = {
  description: "Requires the CSRF token header matching the session.",
  responses: {
    403: {
      description: "CSRF verification failed",
      schema: v.object({ error: v.literal("csrf_failed") }),
    },
  },
};

export const SESSION_REQUIREMENT_OPENAPI: RequirementOpenApi = {
  description: "Requires a signed-in session.",
  responses: {
    401: {
      description: "Unauthorized",
      schema: v.object({ error: v.literal("unauthorized") }),
    },
  },
};

export function wrapCsrfRequirement<T, Ctx>(
  sessionReq: Requirement<SessionContext<T>, Ctx>,
  csrfCookieName: string,
  resolve: (
    request: Request,
    ctx: Readonly<Ctx>,
    session: SessionContext<T>,
  ) => Promise<RequirementResult<true>>,
): Requirement<true, Ctx> {
  return Object.freeze({
    ...defineRequirement<true, Ctx, [Requirement<SessionContext<T>, Ctx>]>(
      "csrf",
      async (request, ctx, [session]): Promise<RequirementResult<true>> => {
        const result = await resolve(request, ctx, session);
        return result;
      },
      {
        deps: [sessionReq],
        openapi: CSRF_REQUIREMENT_OPENAPI,
      },
    ),
    kamskiCsrfCookieName: csrfCookieName,
    kamskiHeaderName: CSRF_TOKEN_HEADER,
    kamskiKind: "csrf" as const,
  });
}

function csrfRequirementFor<T, Ctx>(
  verifyCsrfToken: (sessionId: string, token: string) => Promise<boolean>,
  sessionReq: Requirement<SessionContext<T>, Ctx>,
  csrfCookieName: string,
): Requirement<true, Ctx> {
  return wrapCsrfRequirement(sessionReq, csrfCookieName, async (request, _ctx, session) => {
    if (request.headers.get("sec-fetch-site") === "cross-site" || !originAllowed(request)) {
      return { ok: false, response: json(403, { error: "csrf_failed" }) };
    }
    const token = request.headers.get(CSRF_TOKEN_HEADER);
    if (token === null || !(await verifyCsrfToken(session.id, token))) {
      return { ok: false, response: json(403, { error: "csrf_failed" }) };
    }
    return { ok: true, value: true };
  });
}

export function wrapSessionRequirement<T, Ctx>(
  cookieName: string,
  resolve: (request: Request, ctx: Readonly<Ctx>) => Promise<RequirementResult<SessionContext<T>>>,
): Requirement<SessionContext<T>, Ctx> {
  return Object.freeze({
    ...defineRequirement<SessionContext<T>, Ctx>(
      "session",
      async (request, ctx) => {
        const result = await resolve(request, ctx);
        return result;
      },
      { openapi: SESSION_REQUIREMENT_OPENAPI },
    ),
    kamskiCookieName: cookieName,
    kamskiKind: "session" as const,
  });
}

function sessionRequirementFor<T, Ctx>(
  readSession: (request: Request, ctx: Readonly<Ctx> | undefined) => Promise<Session<T> | null>,
  destroySessionById: (id: string) => Promise<SessionCookiePair>,
  cookieName: string,
): Requirement<SessionContext<T>, Ctx> {
  return wrapSessionRequirement(cookieName, async (request, ctx) => {
    const session = await readSession(request, ctx);
    if (session === null) {
      return { ok: false, response: json(401, { error: "unauthorized" }) };
    }
    let destroyed = false;
    const destroy = async (): Promise<void> => {
      if (destroyed) {
        return;
      }
      destroyed = true;
      const { csrfSetCookie, setCookie } = await destroySessionById(session.id);
      queueResponseSetCookie(request, setCookie);
      queueResponseSetCookie(request, csrfSetCookie);
    };
    return { ok: true, value: { data: session.data, destroy, id: session.id } };
  });
}

export interface SessionRequirements<T, Ctx> {
  csrfRequirement(session: Requirement<SessionContext<T>, Ctx>): Requirement<true, Ctx>;
  sessionRequirement(): Requirement<SessionContext<T>, Ctx>;
}

type ReadSession<T, Ctx> = (
  request: Request,
  ctx: Readonly<Ctx> | undefined,
) => Promise<Session<T> | null>;
type DestroySessionById = (id: string) => Promise<SessionCookiePair>;
type VerifyCsrfToken = (sessionId: string, token: string) => Promise<boolean>;

export function createSessionRequirements<T, Ctx>(args: {
  cookieName: string;
  csrfCookieName: string;
  destroySessionById: DestroySessionById;
  readSession: ReadSession<T, Ctx>;
  verifyCsrfToken: VerifyCsrfToken;
}): SessionRequirements<T, Ctx> {
  const csrfRequirements = new WeakMap<
    Requirement<SessionContext<T>, Ctx>,
    Requirement<true, Ctx>
  >();
  let sessionReq: Requirement<SessionContext<T>, Ctx> | null = null;
  return {
    csrfRequirement: (requiredSession): Requirement<true, Ctx> => {
      let csrfReq = csrfRequirements.get(requiredSession);
      if (csrfReq === undefined) {
        csrfReq = csrfRequirementFor(args.verifyCsrfToken, requiredSession, args.csrfCookieName);
        csrfRequirements.set(requiredSession, csrfReq);
      }
      return csrfReq;
    },
    sessionRequirement: (): Requirement<SessionContext<T>, Ctx> => {
      sessionReq ??= sessionRequirementFor(
        args.readSession,
        args.destroySessionById,
        args.cookieName,
      );
      return sessionReq;
    },
  };
}
