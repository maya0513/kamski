import { queueResponseSetCookie, registerGuardedStore } from "@kamski-js/core/internal";
import {
  createSigner,
  createVerifiedSessionId,
  resolveCookieNames,
  setCookieValue,
  type CookieNames,
  type Signer,
} from "./session-cookies.ts";
import {
  assertSessionManagerOptions,
  type CreatedSession,
  type Session,
  type SessionCookies,
  type SessionManagerOptions,
} from "./session-manager-options.ts";
import {
  capRemainingMsAt,
  resolveSlidingExpiration,
  sessionReadDecision,
  type ResolvedSlidingExpiration,
} from "./session-sliding.ts";
import { assertSessionVersion, type SessionVersionOptions } from "./session-version.ts";

export interface SessionCore<Data, Ctx> {
  clearingCookies(): SessionCookies;
  createSession(data: Data): Promise<CreatedSession<Data>>;
  destroyById(id: string): Promise<SessionCookies>;
  issueCookies(id: string, maxAgeSeconds: number | undefined): Promise<SessionCookies>;
  names: CookieNames;
  newSessionId(createdAt: number): string;
  options: SessionManagerOptions<Data, Ctx>;
  owner: symbol;
  sign: Signer;
  signers: Signer[];
  sliding: ResolvedSlidingExpiration | undefined;
  store: SessionManagerOptions<Data, Ctx>["store"];
  verifiedId(request: Request): Promise<string | null>;
  version: SessionVersionOptions<Data, Ctx> | undefined;
  writeIfPresent(id: string, data: Data, ttlSeconds: number | undefined): Promise<boolean>;
}

export function createSessionCore<Data, Ctx>(
  options: SessionManagerOptions<Data, Ctx>,
): SessionCore<Data, Ctx> {
  const sameSite = assertSessionManagerOptions(options),
    names = resolveCookieNames(options),
    sliding = resolveSlidingExpiration(options.slidingExpiration, options.ttlSeconds),
    version = options.version === undefined ? undefined : assertSessionVersion(options.version),
    secure = options.secure !== false,
    { store } = options,
    signers: Signer[] = [options.secret, ...(options.previousSecrets ?? [])].map((secret) =>
      createSigner(secret),
    ),
    sign = signers[0] as Signer,
    verifiedId = createVerifiedSessionId(names.sessionCookieName, signers),
    owner = Symbol("session manager");
  registerGuardedStore(
    "session store",
    `session manager with cookie "${names.sessionCookieName}"`,
    store.scope,
  );

  const issueCookies = async (
    id: string,
    maxAgeSeconds: number | undefined,
  ): Promise<SessionCookies> => {
    const signature = await sign(`session:${id}`),
      csrfToken = await sign(`csrf:${id}`);
    return {
      csrfSetCookie: setCookieValue(names.csrfCookieName, csrfToken, {
        httpOnly: false,
        maxAgeSeconds,
        sameSite,
        secure,
      }),
      setCookie: setCookieValue(names.sessionCookieName, `${id}.${signature}`, {
        httpOnly: true,
        maxAgeSeconds,
        sameSite,
        secure,
      }),
    };
  };

  const clearingCookies = (): SessionCookies => ({
    csrfSetCookie: setCookieValue(names.csrfCookieName, "", {
      httpOnly: false,
      maxAgeSeconds: 0,
      sameSite,
      secure,
    }),
    setCookie: setCookieValue(names.sessionCookieName, "", {
      httpOnly: true,
      maxAgeSeconds: 0,
      sameSite,
      secure,
    }),
  });

  const newSessionId = (createdAt: number): string =>
    sliding?.maxLifetimeMs === undefined
      ? crypto.randomUUID()
      : `${createdAt}.${crypto.randomUUID()}`;

  const createSession = async (data: Data): Promise<CreatedSession<Data>> => {
    const id = newSessionId(Date.now());
    await store.set(
      id,
      data,
      options.ttlSeconds === undefined ? undefined : { ttlSeconds: options.ttlSeconds },
    );
    return { session: { data, id }, ...(await issueCookies(id, options.ttlSeconds)) };
  };

  const writeIfPresent = async (
    id: string,
    data: Data,
    ttlSeconds: number | undefined,
  ): Promise<boolean> => {
    const setOptions = ttlSeconds === undefined ? undefined : { ttlSeconds };
    if (store.updateIfPresent !== undefined) {
      return store.updateIfPresent(id, data, setOptions);
    }
    const before = await store.get(id);
    if (
      before === undefined ||
      (before.expiresAt !== undefined && before.expiresAt <= Date.now())
    ) {
      return false;
    }
    await store.set(id, data, setOptions);
    const after = await store.get(id);
    return after !== undefined && (after.expiresAt === undefined || after.expiresAt > Date.now());
  };

  const destroyById = async (id: string): Promise<SessionCookies> => {
    await store.delete(id);
    return clearingCookies();
  };
  return {
    clearingCookies,
    createSession,
    destroyById,
    issueCookies,
    names,
    newSessionId,
    options,
    owner,
    sign,
    signers,
    sliding,
    store,
    verifiedId,
    version,
    writeIfPresent,
  };
}

export function buildSessionReader<Data, Ctx>(
  core: SessionCore<Data, Ctx>,
): (request: Request, ctx?: Ctx) => Promise<Session<Data> | null> {
  const { issueCookies, sliding, store, verifiedId, version, writeIfPresent } = core,
    renewed = new WeakSet<Request>(),
    inFlight = new WeakMap<Request, Map<unknown, Promise<Session<Data> | null>>>();
  const readOnce = async (request: Request, ctx: Ctx): Promise<Session<Data> | null> => {
    if (version !== undefined && ctx === undefined) {
      throw new Error("session version check requires the app ctx");
    }
    const id = await verifiedId(request);
    if (id === null) {
      return null;
    }
    const entry = await store.get(id);
    if (entry === undefined) {
      return null;
    }
    const now = Date.now();
    if (entry.expiresAt !== undefined && entry.expiresAt <= now) {
      await store.delete(id);
      return null;
    }
    const remainingMs =
        sliding?.maxLifetimeMs === undefined
          ? undefined
          : capRemainingMsAt(id, sliding.maxLifetimeMs, now),
      decision = sessionReadDecision({
        alreadyRenewed: renewed.has(request),
        expiresAt: entry.expiresAt,
        now,
        remainingMs,
        sliding,
      });
    if (decision.kind === "cap-exceeded") {
      await store.delete(id);
      return null;
    }
    let { data } = entry;
    if (version !== undefined) {
      const current = await version.current(data, ctx);
      if (version.of(data) !== current) {
        const refreshed = version.refresh === undefined ? null : await version.refresh(data, ctx);
        if (refreshed === null || version.of(refreshed) !== current) {
          await store.delete(id);
          return null;
        }
        const remainingTtl =
          entry.expiresAt === undefined ? undefined : (entry.expiresAt - now) / 1000;
        if (!(await writeIfPresent(id, refreshed, remainingTtl))) {
          return null;
        }
        data = refreshed;
      }
    }
    if (decision.kind === "renew") {
      if (!(await writeIfPresent(id, data, decision.ttlSeconds))) {
        return null;
      }
      renewed.add(request);
      const cookies = await issueCookies(id, decision.ttlSeconds);
      queueResponseSetCookie(request, cookies.setCookie);
      queueResponseSetCookie(request, cookies.csrfSetCookie);
    }
    return { data, id };
  };

  const readSession = async (request: Request, ctx?: Ctx): Promise<Session<Data> | null> => {
    let byCtx = inFlight.get(request);
    if (byCtx === undefined) {
      byCtx = new Map();
      inFlight.set(request, byCtx);
    }
    const pending = byCtx.get(ctx);
    if (pending !== undefined) {
      return pending;
    }
    const reading = readOnce(request, ctx as Ctx).finally(() => {
      byCtx.delete(ctx);
    });
    byCtx.set(ctx, reading);
    return reading;
  };
  return readSession;
}
