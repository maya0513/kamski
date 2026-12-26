import { registerGuardedStore, resetStoreScopeGuard } from "@kamski-js/core/internal";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "./config.ts";
import { fakeEntry, rendered } from "./runtime.test-helpers.ts";
import { createWorker } from "./server/cloudflare.ts";

describe("createWorker store scope guard", () => {
  it("refuses to start when a session store is process scope", () => {
    resetStoreScopeGuard();
    try {
      registerGuardedStore("session store", 'session manager with cookie "session"', "process");
      expect(() =>
        createWorker({
          config: resolveConfig(),
          entry: fakeEntry({
            renderRuntimeRoute: async () => rendered("live title", "live-body"),
          }),
          hasError: false,
          hasNotfound: false,
          pages: ["/live"],
        }),
      ).toThrow(
        'this worker cannot start: session manager with cookie "session" uses a session store with scope "process"',
      );
    } finally {
      resetStoreScopeGuard();
    }
  });

  it("starts when the session store is shared scope", () => {
    resetStoreScopeGuard();
    try {
      registerGuardedStore("session store", 'session manager with cookie "session"', "shared");
      expect(() =>
        createWorker({
          config: resolveConfig(),
          entry: fakeEntry({
            renderRuntimeRoute: async () => rendered("live title", "live-body"),
          }),
          hasError: false,
          hasNotfound: false,
          pages: ["/live"],
        }),
      ).not.toThrow();
    } finally {
      resetStoreScopeGuard();
    }
  });
});
