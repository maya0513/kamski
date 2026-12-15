import { describe, expect, it, vi } from "vite-plus/test";
import { createMemorySessionStore, type SessionStore } from "@kamski-js/stores";
import {
  cookiePair,
  manager,
  requestWithCookie,
  type SessionData as Data,
} from "./session-helpers.ts";
import { expectPending } from "./async-helpers.ts";

const T0 = 1_700_000_000_000;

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

describe("sliding expiration store operation awaiting", () => {
  it("does not settle a renewing read until the store write settles", async () => {
    const gated = gatedStore(),
      sessions = manager({
        slidingExpiration: { maxLifetimeSeconds: 5400 },
        ttlSeconds: 3600,
        store: gated.store,
      }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session, setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie);
      now.mockReturnValue(T0 + 2000 * 1000);
      gated.arm();
      const reading = sessions.readSession(requestWithCookie(pair, "/me"));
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
      sessions = manager({
        slidingExpiration: { maxLifetimeSeconds: 5400 },
        ttlSeconds: 3600,
        store: gated.store,
      }),
      now = vi.spyOn(Date, "now").mockReturnValue(T0);
    try {
      const { session, setCookie } = await sessions.createSession({ userId: "7" }),
        pair = cookiePair(setCookie);
      await gated.store.set(session.id, { userId: "7" }, { ttlSeconds: 100_000 });
      now.mockReturnValue(T0 + 5400 * 1000);
      gated.arm();
      const reading = sessions.readSession(requestWithCookie(pair, "/me"));
      await expectPending(reading);
      gated.release();
      await expect(reading).resolves.toBeNull();
    } finally {
      now.mockRestore();
    }
  });

  it("does not settle updateSession until the store write settles", async () => {
    const gated = gatedStore(),
      sessions = manager({
        slidingExpiration: { maxLifetimeSeconds: 5400 },
        ttlSeconds: 3600,
        store: gated.store,
      }),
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
      sessions = manager({
        slidingExpiration: { maxLifetimeSeconds: 5400 },
        ttlSeconds: 3600,
        store: gated.store,
      }),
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
