import type {
  createSessionManager,
  SessionManager,
  SessionManagerOptions,
} from "../../packages/auth/src/index.ts";
import type { createMemorySessionStore, SessionStore } from "../../packages/stores/src/index.ts";
import type { Schema } from "../../packages/validation/src/index.ts";

export interface SessionData {
  userId: string;
}

function managerWith<Endpoint>(
  deps: SessionHelperDeps<Endpoint>,
  overrides: Omit<Partial<SessionManagerOptions<SessionData>>, "version"> = {},
): SessionManager<SessionData> {
  return deps.createSessionManager<SessionData>({
    secret: "test-secret-test-secret-test-secret",
    store: deps.createMemorySessionStore<SessionData>(),
    ...overrides,
  });
}

export function cookiePair(setCookie: string): string {
  return setCookie.slice(0, setCookie.indexOf(";"));
}

export function requestWithCookie(pair: string | null, path = "/"): Request {
  return new Request(`http://localhost${path}`, pair === null ? {} : { headers: { cookie: pair } });
}

function logoutEndpointWith<Endpoint>(
  deps: SessionHelperDeps<Endpoint>,
  sessions: SessionManager<SessionData>,
  handler: (destroy: () => Promise<void>) => Promise<{ ok: boolean } | Response>,
): Endpoint {
  return deps.defineEndpoint(
    {
      auth: { requires: [sessions.sessionRequirement()] },
      method: "GET",
      output: deps.okOutput,
      path: "/logout",
    } as never,
    (async (
      _input: unknown,
      _ctx: unknown,
      [session]: [{ destroy(): Promise<void> }],
    ): Promise<{ ok: boolean } | Response> => handler(async () => session.destroy())) as never,
  );
}

export function postLogout(pair: string): Request {
  return new Request("http://localhost/logout", {
    headers: { cookie: pair },
    method: "GET",
  });
}

export interface GatedStore {
  store: SessionStore<SessionData>;
  arm(): void;
  release(): void;
}

function gatedStoreWith<Endpoint>(deps: SessionHelperDeps<Endpoint>): GatedStore {
  const inner = deps.createMemorySessionStore<SessionData>();
  let gate: Promise<void> | null = null,
    open: (() => void) | null = null;
  const wait = async (): Promise<void> => {
    if (gate !== null) {
      await gate;
    }
  };
  return {
    arm: (): void => {
      gate = new Promise<void>((resolvePromise) => {
        open = resolvePromise;
      });
    },
    release: (): void => {
      open?.();
      gate = null;
      open = null;
    },
    store: {
      scope: "process",
      delete: async (id: string): Promise<void> => {
        await wait();
        await inner.delete(id);
      },
      get: async (id: string) => inner.get(id),
      set: async (id: string, data: SessionData, options): Promise<void> => {
        await wait();
        await inner.set(id, data, options);
      },
    },
  };
}

export interface SessionHelperDeps<Endpoint> {
  createMemorySessionStore: typeof createMemorySessionStore;
  createSessionManager: typeof createSessionManager;
  defineEndpoint(options: never, handler: never): Endpoint;
  okOutput: Schema<{ ok: boolean }>;
}

export interface SessionHelpers<Endpoint> {
  gatedStore(this: void): GatedStore;
  logoutEndpoint(
    this: void,
    sessions: SessionManager<SessionData>,
    handler: (destroy: () => Promise<void>) => Promise<{ ok: boolean } | Response>,
  ): Endpoint;
  manager(
    this: void,
    overrides?: Partial<SessionManagerOptions<SessionData>>,
  ): SessionManager<SessionData>;
}

export function createSessionHelpers<Endpoint>(
  deps: SessionHelperDeps<Endpoint>,
): SessionHelpers<Endpoint> {
  return {
    gatedStore: () => gatedStoreWith(deps),
    logoutEndpoint: (sessions, handler) => logoutEndpointWith(deps, sessions, handler),
    manager: (overrides) => managerWith(deps, overrides),
  };
}
