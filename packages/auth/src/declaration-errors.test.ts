import { markWorkersRuntime, resetStoreScopeGuard } from "@kamski-js/core/internal";
import { createMemorySessionStore } from "@kamski-js/stores";
import { describe, expect, it } from "vite-plus/test";
import {
  expectPlainError,
  expectTypeError,
} from "../../../scripts/test-helpers/declaration-errors.ts";
import { assertAuthStateTtl } from "./auth-state.ts";
import { createSessionManager } from "./index.ts";
import { resolveSlidingExpiration } from "./session-sliding.ts";

const secret = "x".repeat(32);

describe("declaration error kinds", () => {
  it("raises TypeError for wrong types and Error for wrong values", () => {
    const store = createMemorySessionStore();
    expectTypeError(() => {
      assertAuthStateTtl("stateTtlSeconds", "600" as never);
    });
    expectPlainError(() => {
      assertAuthStateTtl("stateTtlSeconds", 30);
    });
    expectTypeError(() => createSessionManager({ secret: 42 as never, store }));
    const { scope: _scope, ...undeclaredStore } = store;
    expectTypeError(() => createSessionManager({ secret, store: undeclaredStore as never }));
    expectPlainError(() => createSessionManager({ secret: "short", store }));
    expectTypeError(() => createSessionManager({ secret, store, ttlSeconds: "3600" as never }));
    expectTypeError(() => createSessionManager({ secret, store, cookieName: 42 as never }));
    expectTypeError(() => createSessionManager({ secret, store, sameSite: 42 as never }));
    expectPlainError(() => createSessionManager({ secret, store, sameSite: "None" as never }));
    expectTypeError(() => resolveSlidingExpiration(true, "3600" as never));
    expectTypeError(() =>
      createSessionManager({
        secret,
        store,
        slidingExpiration: { renewWithinSeconds: "60" as never },
        ttlSeconds: 3600,
      }),
    );
    expectTypeError(() =>
      createSessionManager({
        secret,
        store,
        slidingExpiration: { maxLifetimeSeconds: "7200" as never },
        ttlSeconds: 3600,
      }),
    );
  });
});

describe("workers session store scope guard", () => {
  it("refuses a process scope session store once the worker started", () => {
    resetStoreScopeGuard();
    try {
      markWorkersRuntime();
      expect(() =>
        createSessionManager({
          cookieName: "app_session",
          secret,
          store: createMemorySessionStore(),
        }),
      ).toThrow(
        'this worker cannot start: session manager with cookie "app_session" uses a session store with scope "process"',
      );
    } finally {
      resetStoreScopeGuard();
    }
  });
});
