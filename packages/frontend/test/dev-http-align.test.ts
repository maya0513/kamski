import { createServer, type Server } from "node:http";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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

async function startFakeServer(
  module: ServerEntryModule,
  publicFiles: Record<string, string> = {},
  options: { assetFiles?: Record<string, string>; feeds?: Map<string, string> } = {},
): Promise<Server> {
  const root = await mkdtemp(join(tmpdir(), "kamski-dev-align-"));
  await mkdir(join(root, "public"), { recursive: true });
  await Promise.all(
    Object.entries(publicFiles).map(async ([name, body]) => {
      await mkdir(dirname(join(root, "public", name)), { recursive: true });
      await writeFile(join(root, "public", name), body);
    }),
  );
  await mkdir(join(root, "assets"), { recursive: true });
  await Promise.all(
    Object.entries(options.assetFiles ?? {}).map(async ([name, body]) => {
      await writeFile(join(root, "assets", name), body);
    }),
  );
  const config = resolveConfig({});
  const state: DevState = {
    config,
    feeds: options.feeds ?? new Map(),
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

async function startBrokenServer(): Promise<Server> {
  const root = await mkdtemp(join(tmpdir(), "kamski-dev-align-broken-"));
  await mkdir(join(root, "assets"), { recursive: true });
  await writeFile(join(root, "assets", "app.js"), "asset-body");
  const config = resolveConfig({});
  const ctx: DevContext = {
    assetsDir: join(root, "assets"),
    bundleFile: join(root, "bundle.js"),
    clients: new Set(),
    config,
    root,
    stamp: 0,
    status: { error: "broken build" },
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

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolvePromise) => {
    server.close(() => {
      resolvePromise();
    });
  });
}

afterAll(async () => {
  await Promise.all(
    servers.map(async (server) => {
      await closeServer(server);
    }),
  );
});

const markingMiddleware: ServerEntryModule["middleware"] = async (request, next) => {
  const url = new URL(request.url);
  if (url.pathname === "/blocked") {
    return new Response("blocked by middleware", { status: 403 });
  }
  const response = await next();
  response.headers.set("x-middleware", "applied");
  return response;
};

describe("dev delivery rules aligned with the runtime", () => {
  it("serves built assets under /assets/ while the build is broken", async () => {
    const server = await startBrokenServer();
    const asset = await fetch(`http://127.0.0.1:${portOf(server)}/assets/app.js`);
    expect(asset.status).toBe(200);
    expect(await asset.text()).toBe("asset-body");
    const missing = await fetch(`http://127.0.0.1:${portOf(server)}/assets/missing.js`);
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe("not found");
  });

  it("applies _middleware to pages and wraps the 404 as well", async () => {
    const server = await startFakeServer(fakeModule({ middleware: markingMiddleware }));
    const page = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
    expect(page.status).toBe(200);
    expect(page.headers.get("x-middleware")).toBe("applied");
    expect(await page.text()).toContain("live-body");
    const blocked = await fetch(`http://127.0.0.1:${portOf(server)}/blocked`);
    expect(blocked.status).toBe(403);
    expect(await blocked.text()).toBe("blocked by middleware");
    const missing = await fetch(`http://127.0.0.1:${portOf(server)}/nowhere`);
    expect(missing.status).toBe(404);
    expect(missing.headers.get("x-middleware")).toBe("applied");
  });

  it("fails when _middleware does not return a Response", async () => {
    const server = await startFakeServer(
      fakeModule({ middleware: (() => "nope") as unknown as ServerEntryModule["middleware"] }),
    );
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
    expect(res.status).toBe(500);
    expect(await res.text()).toContain("middleware must return a Response");
  });

  it("judges endpoints before public files, like the runtime", async () => {
    const server = await startFakeServer(
      fakeModule({
        executeBackend: async (request) => {
          await Promise.resolve();
          const { pathname } = new URL(request.url);
          return pathname === "/api.txt" ? new Response("backend-body") : null;
        },
      }),
      { "api.txt": "public-body", "only.txt": "public-only" },
    );
    const both = await fetch(`http://127.0.0.1:${portOf(server)}/api.txt`);
    expect(both.status).toBe(200);
    expect(await both.text()).toBe("backend-body");
    const only = await fetch(`http://127.0.0.1:${portOf(server)}/only.txt`);
    expect(only.status).toBe(200);
    expect(await only.text()).toBe("public-only");
    const head = await fetch(`http://127.0.0.1:${portOf(server)}/only.txt`, { method: "HEAD" });
    expect(head.status).toBe(200);
    const post = await fetch(`http://127.0.0.1:${portOf(server)}/only.txt`, { method: "POST" });
    expect(post.status).toBe(404);
  });

  it("answers 404 for non-GET/HEAD asset requests, like the runtime", async () => {
    const server = await startFakeServer(fakeModule(), {}, { assetFiles: { "app.js": "asset" } });
    const get = await fetch(`http://127.0.0.1:${portOf(server)}/assets/app.js`);
    expect(get.status).toBe(200);
    expect(await get.text()).toBe("asset");
    const post = await fetch(`http://127.0.0.1:${portOf(server)}/assets/app.js`, {
      method: "POST",
    });
    expect(post.status).toBe(404);
    await post.text();
  });

  it("probes public file candidates like the runtime", async () => {
    const server = await startFakeServer(fakeModule(), {
      "about.html": "about-body",
      "guide/index.html": "guide-body",
    });
    const about = await fetch(`http://127.0.0.1:${portOf(server)}/about`);
    expect(about.status).toBe(200);
    expect(await about.text()).toBe("about-body");
    const guide = await fetch(`http://127.0.0.1:${portOf(server)}/guide`);
    expect(guide.status).toBe(200);
    expect(await guide.text()).toBe("guide-body");
  });

  it("serves feeds as application/rss+xml in dev and the runtime alike", async () => {
    const xml = "<rss><channel><title>t</title></channel></rss>";
    const server = await startFakeServer(
      fakeModule(),
      { "sitemap.xml": "<urlset/>" },
      { feeds: new Map([["/blog.xml", xml]]) },
    );
    const devFeed = await fetch(`http://127.0.0.1:${portOf(server)}/blog.xml`);
    expect(devFeed.status).toBe(200);
    expect(devFeed.headers.get("content-type")).toBe("application/rss+xml; charset=utf-8");
    expect(await devFeed.text()).toBe(xml);
    const devSitemap = await fetch(`http://127.0.0.1:${portOf(server)}/sitemap.xml`);
    expect(devSitemap.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    await devSitemap.text();
    const module = fakeModule(),
      app: RuntimeApp = {
        config: resolveConfig({}),
        entry: {
          executeBackend: module.executeBackend,
          middleware: null,
          renderRoute: module.renderRoute,
          renderRuntimeRoute: module.renderRuntimeRoute,
        },
        feedPaths: ["/blog.xml"],
        hasError: false,
        hasNotfound: false,
        hooks: null,
        pages: createRouter([{ pattern: "/live", value: "/live" }]),
      },
      handler = createRuntimeHandler(app, async (pathname) => {
        await Promise.resolve();
        return pathname === "/blog.xml"
          ? new Response(xml, { headers: { "content-type": "application/xml; charset=utf-8" } })
          : new Response("<urlset/>", {
              headers: { "content-type": "application/xml; charset=utf-8" },
            });
      }),
      runtimeFeed = await handler(new Request("http://localhost/blog.xml"));
    expect(runtimeFeed.status).toBe(200);
    expect(runtimeFeed.headers.get("content-type")).toBe("application/rss+xml; charset=utf-8");
    expect(await runtimeFeed.text()).toBe(xml);
    const runtimeSitemap = await handler(new Request("http://localhost/sitemap.xml"));
    expect(runtimeSitemap.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    await runtimeSitemap.text();
  });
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
    devRes = await fetch(`http://127.0.0.1:${portOf(server)}/live`, {
      headers: devSetup.headers,
    }),
    dev: Observed = { body: await devRes.text(), calls: devRecorder.calls, status: devRes.status };
  const runtimeRecorder = hookRecorder(),
    runtimeSetup = await setup(runtimeRecorder),
    runtimeModule = fakeModule({ hooks: runtimeRecorder.hooks, ...runtimeSetup.overrides }),
    app: RuntimeApp = {
      config: resolveConfig({}),
      entry: {
        executeBackend: runtimeModule.executeBackend,
        getCtx: runtimeModule.getCtx,
        hooks: runtimeModule.hooks,
        middleware: runtimeModule.middleware,
        renderRoute: runtimeModule.renderRoute,
        renderRuntimeRoute: runtimeModule.renderRuntimeRoute,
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
      new Request("http://localhost/live", { headers: runtimeSetup.headers }),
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
