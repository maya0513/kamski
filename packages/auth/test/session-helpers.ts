import { createMemorySessionStore, type SessionStore } from "@kamski-js/stores";
import {
  createSessionManager,
  type SessionManager,
  type SessionManagerOptions,
} from "../src/index.ts";
import { defineEndpoint, type Endpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";

export interface SessionData {
  userId: string;
}

export function manager(
  overrides: Partial<SessionManagerOptions<SessionData>> = {},
): SessionManager<SessionData> {
  return createSessionManager<SessionData>({
    secret: "test-secret-test-secret-test-secret",
    store: createMemorySessionStore<SessionData>(),
    ...overrides,
  });
}

export function cookiePair(setCookie: string): string {
  return setCookie.slice(0, setCookie.indexOf(";"));
}

export function requestWithCookie(pair: string | null, path = "/"): Request {
  return new Request(`http://localhost${path}`, pair === null ? {} : { headers: { cookie: pair } });
}

export function logoutEndpoint(
  sessions: SessionManager<SessionData>,
  handler: (destroy: () => Promise<void>) => Promise<{ ok: boolean } | Response>,
): Endpoint {
  return defineEndpoint(
    {
      auth: { requires: [sessions.sessionRequirement()] },
      method: "GET",
      output: v.object({ ok: v.boolean() }),
      path: "/logout",
    },
    async (_input, _ctx, [session]) => handler(async () => session.destroy()),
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

export function gatedStore(): GatedStore {
  const inner = createMemorySessionStore<SessionData>();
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
