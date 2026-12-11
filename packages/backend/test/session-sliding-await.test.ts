import { describe, expect, it, vi } from "vite-plus/test";
import {
  createMemorySessionStore,
  createSessionManager,
  type SessionManager,
  type SessionStore,
} from "../src/index.ts";

interface Data {
  userId: string;
}

const T0 = 1_700_000_000_000;

function manager(store: SessionStore<Data>): SessionManager<Data> {
  return createSessionManager<Data>({
    secret: "test-secret",
    slidingExpiration: { maxLifetimeSeconds: 5400 },
    store,
    ttlSeconds: 3600,
  });
}

function cookiePair(setCookie: string): string {
  return setCookie.slice(0, setCookie.indexOf(";"));
}

function requestWithCookie(pair: string): Request {
  return new Request("http://localhost/me", { headers: { cookie: pair } });
}

function gatedStore(): {
  store: SessionStore<Data>;
  arm(): void;
  release(): void;
} {
  const inner = createMemorySessionStore<Data>();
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
      set: async (id: string, data: Data, options): Promise<void> => {
        await wait();
        await inner.set(id, data, options);
      },
    },
  };
}

async function expectPending(promise: Promise<unknown>): Promise<void> {
  let settled = false;
  const observed = promise.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  expect(observed).toBeInstanceOf(Promise);
  await new Promise<void>((resolvePromise) => {
    setTimeout(resolvePromise, 10);
  });
  expect(settled).toBe(false);
}

describe("sliding expiration store operation awaiting", () => {
  it("does not settle a renewing read until the store write settles", async () => {
    const gated = gatedStore(),
      sessions = manager(gated.store),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session, setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie);
      now.mockReturnValue(T0 + 2000 * 1000);
      gated.arm();
      const reading = sessions.readSession(requestWithCookie(pair));
      await expectPending(reading);
      gated.release();
      await expect(reading).resolves.toEqual({
        data: { userId: "7" },
        id: session.id,
      });
    } finally {
      now.mockRestore();
    }
  });

  it("does not settle a capped read until the store delete settles", async () => {
    const gated = gatedStore(),
      sessions = manager(gated.store),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session, setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie);
      await gated.store.set(session.id, { userId: "7" }, { ttlSeconds: 100_000 });
      now.mockReturnValue(T0 + 5400 * 1000);
      gated.arm();
      const reading = sessions.readSession(requestWithCookie(pair));
      await expectPending(reading);
      gated.release();
      await expect(reading).resolves.toBeNull();
    } finally {
      now.mockRestore();
    }
  });

  it("does not settle updateSession until the store write settles", async () => {
    const gated = gatedStore(),
      sessions = manager(gated.store),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session } = await sessions.createSession({ userId: "7" });
      gated.arm();
      const updating = sessions.updateSession(session.id, { userId: "8" });
      await expectPending(updating);
      gated.release();
      await updating;
      await expect(gated.store.get(session.id)).resolves.toEqual({
        data: { userId: "8" },
        expiresAt: T0 + 3600 * 1000,
      });
    } finally {
      now.mockRestore();
    }
  });

  it("does not settle updateSession at the cap until the store delete settles", async () => {
    const gated = gatedStore(),
      sessions = manager(gated.store),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session } = await sessions.createSession({ userId: "7" });
      now.mockReturnValue(T0 + 5400 * 1000);
      gated.arm();
      const updating = sessions.updateSession(session.id, { userId: "8" });
      await expectPending(updating);
      gated.release();
      await updating;
      await expect(gated.store.get(session.id)).resolves.toBeUndefined();
    } finally {
      now.mockRestore();
    }
  });
});
