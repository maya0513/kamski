import { v } from "@kamski-js/validation";
import {
  json,
  defineRequirement,
  type Requirement,
  type RequirementOpenApi,
  type RequirementResult,
} from "@kamski-js/backend";
import { queueResponseSetCookie } from "@kamski-js/core/internal";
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

function authorityOf(url: string): string | undefined {
  const schemeEnd = url.indexOf("://");
  if (schemeEnd <= 0) {
    return undefined;
  }
  const start = schemeEnd + 3;
  let end = start;
  while (end < url.length && url[end] !== "/" && url[end] !== "?" && url[end] !== "#") {
    end += 1;
  }
  return url.slice(start, end);
}

function originAllowed(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) {
    return true;
  }
  const host = request.headers.get("host") ?? authorityOf(request.url);
  if (host !== undefined && authorityOf(origin) === host) {
    return true;
  }
  try {
    return new URL(origin).host === (host ?? new URL(request.url).host);
  } catch {
    return false;
  }
}

export function wrapCsrfRequirement<T>(
  sessionReq: Requirement<SessionContext<T>, unknown>,
  csrfCookieName: string,
  resolve: (
    request: Request,
    ctx: unknown,
    session: SessionContext<T>,
  ) => Promise<RequirementResult<true>>,
): Requirement<true, unknown> {
  return Object.freeze({
    ...defineRequirement(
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

function csrfRequirementFor<T>(
  verifyCsrfToken: (sessionId: string, token: string) => Promise<boolean>,
  sessionReq: Requirement<SessionContext<T>, unknown>,
  csrfCookieName: string,
): Requirement<true, unknown> {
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

export function wrapSessionRequirement<T>(
  cookieName: string,
  resolve: (request: Request, ctx: unknown) => Promise<RequirementResult<SessionContext<T>>>,
): Requirement<SessionContext<T>, unknown> {
  return Object.freeze({
    ...defineRequirement<SessionContext<T>, unknown>(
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

function sessionRequirementFor<T>(
  readSession: (request: Request) => Promise<Session<T> | null>,
  destroySessionById: (id: string) => Promise<SessionCookiePair>,
  cookieName: string,
): Requirement<SessionContext<T>, unknown> {
  return wrapSessionRequirement(cookieName, async (request) => {
    const session = await readSession(request);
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

export interface SessionRequirements<T> {
  csrfRequirement(session: Requirement<SessionContext<T>, unknown>): Requirement<true, unknown>;
  sessionRequirement(): Requirement<SessionContext<T>, unknown>;
}

type ReadSession<T> = (request: Request) => Promise<Session<T> | null>;
type DestroySessionById = (id: string) => Promise<SessionCookiePair>;
type VerifyCsrfToken = (sessionId: string, token: string) => Promise<boolean>;

export function createSessionRequirements<T>(args: {
  cookieName: string;
  csrfCookieName: string;
  destroySessionById: DestroySessionById;
  readSession: ReadSession<T>;
  verifyCsrfToken: VerifyCsrfToken;
}): SessionRequirements<T> {
  const csrfRequirements = new WeakMap<
    Requirement<SessionContext<T>, unknown>,
    Requirement<true, unknown>
  >();
  let sessionReq: Requirement<SessionContext<T>, unknown> | null = null;
  return {
    csrfRequirement: (requiredSession): Requirement<true, unknown> => {
      let csrfReq = csrfRequirements.get(requiredSession);
      if (csrfReq === undefined) {
        csrfReq = csrfRequirementFor(args.verifyCsrfToken, requiredSession, args.csrfCookieName);
        csrfRequirements.set(requiredSession, csrfReq);
      }
      return csrfReq;
    },
    sessionRequirement: (): Requirement<SessionContext<T>, unknown> => {
      sessionReq ??= sessionRequirementFor(
        args.readSession,
        args.destroySessionById,
        args.cookieName,
      );
      return sessionReq;
    },
  };
}
