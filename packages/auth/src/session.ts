import { json, type Requirement, type RequirementResult } from "@kamski-js/backend";
import { signInPath } from "@kamski-js/core";
import { originAllowed, queueResponseSetCookie } from "@kamski-js/core/internal";
import { timingSafeEqual } from "./session-cookies.ts";
import { buildSessionReader, createSessionCore, type SessionCore } from "./session-core.ts";
import {
  assertSessionRequirementInstance,
  buildCsrfRequirement,
  buildSessionRequirement,
  markSessionRequirement,
  type SessionContext,
} from "./session-requirements.ts";
import { capRemainingMs } from "./session-sliding.ts";
import type { SessionVersionOptions } from "./session-version.ts";

export type { SessionContext } from "./session-requirements.ts";
export type { SessionVersionOptions } from "./session-version.ts";

export type {
  CreatedSession,
  Session,
  SessionCookies,
  SessionGuard,
  SessionManager,
  SessionManagerOptions,
} from "./session-manager-options.ts";
import type {
  CreatedSession,
  Session,
  SessionCookies,
  SessionGuard,
  SessionManager,
  SessionManagerOptions,
} from "./session-manager-options.ts";

function buildSessionRequirements<Data, Ctx>(
  core: SessionCore<Data, Ctx>,
  readSession: (request: Request, ctx?: Ctx) => Promise<Session<Data> | null>,
): {
  csrfRequirement: SessionManager<Data, Ctx, boolean>["csrfRequirement"];
  sessionRequirement: SessionManager<Data, Ctx, boolean>["sessionRequirement"];
} {
  const { destroyById, names, owner, signers } = core;
  let sessionReq: Requirement<SessionContext<Data>, Ctx> | null = null;
  let csrfReq: Requirement<true, Ctx> | null = null;

  const sessionRequirement = (): Requirement<SessionContext<Data>, Ctx> => {
    if (sessionReq === null) {
      sessionReq = buildSessionRequirement<Data, Ctx>(
        names.sessionCookieName,
        async (request, ctx): Promise<RequirementResult<SessionContext<Data>>> => {
          const session = await readSession(request, ctx);
          if (session === null) {
            return { ok: false, response: json(401, { error: "unauthorized" }) };
          }
          let destroying: Promise<void> | null = null;
          return {
            ok: true,
            value: {
              data: session.data,
              destroy: async (): Promise<void> => {
                destroying ??= (async (): Promise<void> => {
                  const cookies = await destroyById(session.id);
                  queueResponseSetCookie(request, cookies.setCookie);
                  queueResponseSetCookie(request, cookies.csrfSetCookie);
                })();
                return destroying;
              },
              id: session.id,
            },
          };
        },
      );
      markSessionRequirement(sessionReq, owner);
    }
    return sessionReq;
  };

  const csrfRequirement = (
    requirement: Requirement<SessionContext<Data>, Ctx>,
  ): Requirement<true, Ctx> => {
    assertSessionRequirementInstance(requirement, owner, "csrf requirement session dependency");
    csrfReq ??= buildCsrfRequirement<Data, Ctx>(
      requirement,
      names.csrfCookieName,
      async (request, _ctx, [session]): Promise<RequirementResult<true>> => {
        const token = request.headers.get("x-csrf-token");
        if (
          token !== null &&
          request.headers.get("sec-fetch-site") !== "cross-site" &&
          originAllowed(request)
        ) {
          for (const signer of signers) {
            if (timingSafeEqual(await signer(`csrf:${session.id}`), token)) {
              return { ok: true, value: true };
            }
          }
        }
        return { ok: false, response: json(403, { error: "csrf_failed" }) };
      },
    );
    return csrfReq;
  };
  return { csrfRequirement, sessionRequirement };
}

function buildSessionManager<Data, Ctx>(
  core: SessionCore<Data, Ctx>,
  readSession: (request: Request, ctx?: Ctx) => Promise<Session<Data> | null>,
  requirements: ReturnType<typeof buildSessionRequirements<Data, Ctx>>,
): SessionManager<Data, Ctx, boolean> {
  const {
      clearingCookies,
      createSession,
      destroyById,
      issueCookies,
      newSessionId,
      options,
      sign,
      sliding,
      store,
      verifiedId,
      version,
      writeIfPresent,
    } = core,
    { csrfRequirement, sessionRequirement } = requirements;
  return {
    createSession,
    csrfRequirement,
    destroyPresentedSession: async (request: Request): Promise<SessionCookies | null> => {
      const id = await verifiedId(request);
      if (id === null) {
        return null;
      }
      await store.delete(id);
      return clearingCookies();
    },
    destroySession: async (request: Request): Promise<SessionCookies> => {
      const id = await verifiedId(request);
      if (id !== null) {
        await store.delete(id);
      }
      return clearingCookies();
    },
    destroySessionById: destroyById,
    issueCsrfToken: async (sessionId: string): Promise<string> => sign(`csrf:${sessionId}`),
    readSession,
    requireSession: async (request: Request, ...args: unknown[]): Promise<SessionGuard<Data>> => {
      if (version !== undefined && args.length < 2) {
        throw new Error("session version check requires the app ctx");
      }
      const redirectTo = args.at(-1) as string,
        ctx = (version === undefined ? undefined : args[0]) as Ctx,
        session = await readSession(request, ctx);
      if (session !== null) {
        return { ok: true, session };
      }
      if (!redirectTo.startsWith("/") || redirectTo.startsWith("//")) {
        return { ok: false, redirectTo };
      }
      const url = new URL(request.url);
      return {
        ok: false,
        redirectTo: signInPath(redirectTo, url.pathname, url.searchParams),
      };
    },
    rotateSession: async (request: Request, data: Data): Promise<CreatedSession<Data>> => {
      const oldId = await verifiedId(request),
        maxLifetimeMs = sliding?.maxLifetimeMs,
        capped = oldId !== null && maxLifetimeMs !== undefined,
        createdAt = capped ? Number(oldId.slice(0, oldId.indexOf("."))) : Date.now(),
        id = newSessionId(createdAt),
        remainingMs =
          capped && maxLifetimeMs !== undefined ? capRemainingMs(oldId, maxLifetimeMs) : undefined,
        ttlSeconds =
          options.ttlSeconds === undefined || remainingMs === undefined
            ? options.ttlSeconds
            : Math.min(options.ttlSeconds, Math.max(remainingMs, 0) / 1000);
      await store.set(id, data, ttlSeconds === undefined ? undefined : { ttlSeconds });
      if (oldId !== null && oldId !== id) {
        await store.delete(oldId);
      }
      return { session: { data, id }, ...(await issueCookies(id, ttlSeconds)) };
    },
    sessionRequirement,
    updateSession: async (id: string, data: Data): Promise<void> => {
      let { ttlSeconds } = options;
      if (sliding?.maxLifetimeMs !== undefined) {
        const remainingMs = capRemainingMs(id, sliding.maxLifetimeMs);
        if (remainingMs <= 0) {
          await store.delete(id);
          return;
        }
        ttlSeconds = Math.min(ttlSeconds as number, remainingMs / 1000);
      }
      await writeIfPresent(id, data, ttlSeconds);
    },
  };
}

export function createSessionManager<Data, Ctx = unknown>(
  options: SessionManagerOptions<Data, Ctx> & { version: SessionVersionOptions<Data, Ctx> },
): SessionManager<Data, Ctx, true>;
export function createSessionManager<Data, Ctx = unknown>(
  options: SessionManagerOptions<Data, Ctx> & { version?: undefined },
): SessionManager<Data, Ctx>;
export function createSessionManager<Data, Ctx = unknown>(
  options: SessionManagerOptions<Data, Ctx>,
): SessionManager<Data, Ctx, boolean> {
  const core = createSessionCore(options),
    readSession = buildSessionReader(core);
  return buildSessionManager(core, readSession, buildSessionRequirements(core, readSession));
}

export type { ResolvedSlidingExpiration, SlidingExpirationOptions } from "./session-sliding.ts";
