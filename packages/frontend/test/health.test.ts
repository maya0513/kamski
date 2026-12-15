import { defineHealth, defineLifecycle } from "@kamski-js/core";
import { describe, expect, it, vi } from "vite-plus/test";
import { resolveConfig } from "../src/config.ts";
import {
  createRuntimeApp,
  createRuntimeHandler,
  type RuntimeEntry,
} from "../src/routing/runtime.ts";
import { fakeEntry, noStatic } from "./runtime-helpers.ts";

const config = resolveConfig({ title: "health test" });

function appWith(entry: RuntimeEntry, pages: string[] = ["/live"]) {
  return createRuntimeApp({
    config,
    entry,
    hasError: false,
    hasNotfound: false,
    pages,
  });
}

describe("runtime health declaration", () => {
  it("answers liveness and readiness before pages and endpoints", async () => {
    const lifecycle = defineLifecycle({ signals: false }),
      health = defineHealth<{ ready: boolean }>({
        checks: { db: (ctx) => ctx.ready },
        lifecycle,
      }),
      executeBackend = vi.fn(async () => new Response("backend")),
      entry = fakeEntry({
        executeBackend,
        getCtx: async () => ({ ready: true }),
        health,
        hooks: { onRequest: () => {}, onResponse: () => {} },
        lifecycle,
      }),
      handler = createRuntimeHandler(appWith(entry), noStatic);
    const live = await handler(new Request("http://localhost/healthz"));
    expect(live.status).toBe(200);
    expect(live.headers.get("x-request-id")).not.toBeNull();
    const ready = await handler(new Request("http://localhost/readyz"));
    await expect(ready.json()).resolves.toMatchObject({ status: "ok" });
    expect(executeBackend).not.toHaveBeenCalled();
    lifecycle.beginShutdown();
    const draining = await handler(new Request("http://localhost/readyz"));
    expect(draining.status).toBe(503);
    const stillLive = await handler(new Request("http://localhost/healthz"));
    expect(stillLive.status).toBe(200);
  });

  it("answers health without hooks or a ctx factory", async () => {
    const entry = fakeEntry({ health: defineHealth() }),
      handler = createRuntimeHandler(appWith(entry), noStatic);
    const ready = await handler(new Request("http://localhost/readyz"));
    expect(ready.status).toBe(200);
    const page = await handler(new Request("http://localhost/live"));
    expect(page.status).toBe(200);
  });

  it("rejects health paths that conflict with a page or endpoint", () => {
    const health = defineHealth();
    expect(() => appWith(fakeEntry({ health }), ["/healthz"])).toThrow(
      "conflicts with a declared page or endpoint",
    );
    expect(() => appWith(fakeEntry({ endpointList: [{ path: "/readyz" }], health }))).toThrow(
      "conflicts with a declared page or endpoint",
    );
    expect(() => appWith(fakeEntry({ endpointList: [{ path: "/api/x" }], health }))).not.toThrow();
    expect(() => appWith(fakeEntry({ health: null }))).not.toThrow();
  });
});
