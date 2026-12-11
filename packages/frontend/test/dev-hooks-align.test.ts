import { createServer, type Server } from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vite-plus/test";
import { createMemorySessionStore, createSessionManager } from "@kamski-js/backend";
import { h } from "preact";
import type { ServerEntryModule } from "../src/build/build.ts";
import { resolveConfig } from "../src/config.ts";
import { createRequestHandler } from "../src/dev/dev-http.ts";
import type { DevContext, DevState } from "../src/dev/dev.ts";
import { renderPage } from "../src/render/render.ts";
import { createRouter } from "../src/routing/router.ts";
import { createRuntimeHandler, type RuntimeApp } from "../src/routing/runtime.ts";

function fakeModule(overrides: Partial<ServerEntryModule> = {}): ServerEntryModule {
  return {
    pageModes: {},
    endpointList: [],
    executeBackend: async () => {
      await Promise.resolve();
      return null;
    },
    features: { endpointCount: 0, hasLoad: false },
    hooks: null,
    middleware: null,
    openApiDocument: null,
    enumerateStaticPaths: async () => {
      await Promise.resolve();
      return {};
    },
    renderFeeds: async () => {
      await Promise.resolve();
      return [];
    },
    renderAll: async () => {
      await Promise.resolve();
      return [];
    },
    renderRoute: async () => {
      await Promise.resolve();
      return { skipped: true };
    },
    renderRuntimeRoute: async () => {
      await Promise.resolve();
      return {
        meta: undefined,
        page: renderPage(h("main", null, "live-body")),
        title: "live",
      };
    },
    ...overrides,
  };
}

const servers: Server[] = [];

async function startFakeServer(module: ServerEntryModule): Promise<Server> {
  const root = await mkdtemp(join(tmpdir(), "kamski-dev-hooks-align-"));
  const config = resolveConfig({});
  const state: DevState = {
    config,
    feeds: new Map(),
    hasError: false,
    hasNotfound: false,
    module,
    pages: createRouter([
      { pattern: "/live", value: "/live" },
      { pattern: "/blocked", value: "/blocked" },
    ]),
  };
  const ctx: DevContext = {
    assetsDir: join(root, "assets"),
    bundleFile: join(root, "bundle.js"),
    clients: new Set(),
    config,
    root,
    stamp: 0,
    status: { state },
    vite: null,
    workersVariants: 0,
    workDir: join(root, ".kamski"),
  };
  const server = createServer(createRequestHandler(ctx));
  servers.push(server);
  await new Promise<void>((resolvePromise) => {
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  return server;
}

function portOf(server: Server): number {
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("server has no port");
  }
  return address.port;
}

afterAll(async () => {
  await Promise.all(
    servers.map(async (server) => {
      await new Promise<void>((resolvePromise) => {
        server.close(() => {
          resolvePromise();
        });
      });
    }),
  );
});

interface HookRecorder {
  calls: string[];
  hooks: NonNullable<ServerEntryModule["hooks"]>;
}

function ctxLabel(ctx: unknown): string {
  if (ctx === undefined) {
    return "undefined";
  }
  if (ctx === null) {
    return "null";
  }
  return (ctx as { tag: string }).tag;
}

function hookRecorder(): HookRecorder {
  const calls: string[] = [];
  return {
    calls,
    hooks: {
      onError: (error, _request, ctx) => {
        calls.push(
          `error:${error instanceof Error ? error.message : String(error)}:ctx=${ctxLabel(ctx)}`,
        );
      },
      onRequest: (_request, ctx) => {
        calls.push(`request:ctx=${ctxLabel(ctx)}`);
      },
      onResponse: (response, _request, ctx) => {
        calls.push(
          `response:${response.status}:ctx=${ctxLabel(ctx)}:set-cookie=${response.headers.get("set-cookie") !== null}`,
        );
      },
    },
  };
}

interface Observed {
  body: string;
  calls: string[];
  status: number;
}

async function observeBoth(
  setup: (recorder: HookRecorder) => Promise<{
    headers?: Record<string, string>;
    overrides: Partial<ServerEntryModule>;
  }>,
): Promise<{ dev: Observed; runtime: Observed }> {
  const devRecorder = hookRecorder(),
    devSetup = await setup(devRecorder),
    devModule = fakeModule({ hooks: devRecorder.hooks, ...devSetup.overrides }),
    server = await startFakeServer(devModule),
    devRes = await fetch(
      `http://127.0.0.1:${portOf(server)}/live`,
      devSetup.headers === undefined ? {} : { headers: devSetup.headers },
    ),
    dev: Observed = { body: await devRes.text(), calls: devRecorder.calls, status: devRes.status };
  const runtimeRecorder = hookRecorder(),
    runtimeSetup = await setup(runtimeRecorder),
    runtimeModule = fakeModule({ hooks: runtimeRecorder.hooks, ...runtimeSetup.overrides }),
    app: RuntimeApp = {
      config: resolveConfig({}),
      entry: {
        executeBackend: async (request) => runtimeModule.executeBackend(request),
        ...(runtimeModule.getCtx === undefined
          ? {}
          : { getCtx: async () => (runtimeModule.getCtx as () => Promise<unknown>)() }),
        hooks: runtimeModule.hooks,
        middleware: runtimeModule.middleware,
        renderRoute: async (...args) => runtimeModule.renderRoute(...args),
        renderRuntimeRoute: async (...args) => runtimeModule.renderRuntimeRoute(...args),
      },
      hasError: false,
      hasNotfound: false,
      hooks: runtimeModule.hooks,
      pages: createRouter([
        { pattern: "/live", value: "/live" },
        { pattern: "/blocked", value: "/blocked" },
      ]),
    },
    handler = createRuntimeHandler(app, async () => {
      await Promise.resolve();
      return null;
    }),
    runtimeRes = await handler(
      new Request(
        "http://localhost/live",
        runtimeSetup.headers === undefined ? {} : { headers: runtimeSetup.headers },
      ),
    ),
    runtime: Observed = {
      body: await runtimeRes.text(),
      calls: runtimeRecorder.calls,
      status: runtimeRes.status,
    };
  return { dev, runtime };
}

describe("dev hooks aligned with the runtime", () => {
  it("fails before the backend when getCtx throws, with an undefined ctx on error", async () => {
    const { dev, runtime } = await observeBoth(async (recorder) => {
      await Promise.resolve();
      return {
        overrides: {
          executeBackend: async () => {
            await Promise.resolve();
            recorder.calls.push("backend");
            return new Response("backend-body");
          },
          getCtx: async () => {
            await Promise.resolve();
            throw new Error("ctx boom");
          },
        },
      };
    });
    expect(dev.status).toBe(500);
    expect(runtime.status).toBe(500);
    expect(dev.calls).toEqual(["error:ctx boom:ctx=undefined"]);
    expect(runtime.calls).toEqual(dev.calls);
  });

  it("notifies onError once when the backend throws", async () => {
    const { dev, runtime } = await observeBoth(async () => {
      await Promise.resolve();
      return {
        overrides: {
          executeBackend: async () => {
            await Promise.resolve();
            throw new Error("backend boom");
          },
          getCtx: async () => {
            await Promise.resolve();
            return { tag: "app-ctx" };
          },
        },
      };
    });
    expect(dev.status).toBe(500);
    expect(runtime.status).toBe(500);
    expect(dev.calls).toEqual(["error:backend boom:ctx=app-ctx"]);
    expect(runtime.calls).toEqual(dev.calls);
  });

  it("notifies onRequest then onError when page rendering throws", async () => {
    const { dev, runtime } = await observeBoth(async () => {
      await Promise.resolve();
      return {
        overrides: {
          getCtx: async () => {
            await Promise.resolve();
            return { tag: "app-ctx" };
          },
          renderRuntimeRoute: async () => {
            await Promise.resolve();
            throw new Error("render boom");
          },
        },
      };
    });
    expect(dev.status).toBe(500);
    expect(runtime.status).toBe(500);
    expect(dev.calls).toEqual(["request:ctx=app-ctx", "error:render boom:ctx=app-ctx"]);
    expect(runtime.calls).toEqual(dev.calls);
  });

  it("lets onResponse see queued set-cookie headers", async () => {
    const t0 = 1_700_000_000_000,
      now = vi.spyOn(Date, "now").mockReturnValue(t0);
    try {
      const { dev, runtime } = await observeBoth(async () => {
        now.mockReturnValue(t0);
        const manager = createSessionManager<{ userId: string }>({
          secret: "align-secret-0123456789abcdef",
          slidingExpiration: true,
          store: createMemorySessionStore<{ userId: string }>(),
          ttlSeconds: 3600,
        });
        const { setCookie } = await manager.createSession({ userId: "7" });
        now.mockReturnValue(t0 + 2000 * 1000);
        return {
          headers: { cookie: setCookie.slice(0, setCookie.indexOf(";")) },
          overrides: {
            renderRuntimeRoute: async (...args) => {
              await manager.readSession(args[3]);
              return {
                meta: undefined,
                page: renderPage(h("main", null, "live-body")),
                title: "live",
              };
            },
          },
        };
      });
      expect(dev.status).toBe(200);
      expect(runtime.status).toBe(200);
      expect(dev.calls).toEqual([
        "request:ctx=undefined",
        "response:200:ctx=undefined:set-cookie=true",
      ]);
      expect(runtime.calls).toEqual(dev.calls);
    } finally {
      now.mockRestore();
    }
  });
});
