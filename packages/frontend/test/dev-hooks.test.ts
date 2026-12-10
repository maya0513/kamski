import { createServer, type Server } from "node:http";
import { cp, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { ServerEntryModule } from "../src/build/build.ts";
import { resolveConfig } from "../src/config.ts";
import { startDevServer, type DevContext, type DevServer, type DevState } from "../src/dev/dev.ts";
import { createRequestHandler } from "../src/dev/dev-http.ts";
import { renderPage } from "../src/render/render.ts";
import { createRouter } from "../src/routing/router.ts";
import { h } from "preact";

type Hooks = NonNullable<ServerEntryModule["hooks"]>;

interface RecordedHook {
  ctx: unknown;
  kind: "error" | "request" | "response";
  message?: string;
  status?: number;
  url: string;
}

function recordingHooks(calls: RecordedHook[]): Hooks {
  return {
    onError: (error, request, ctx) => {
      calls.push({
        ctx,
        kind: "error",
        message: error instanceof Error ? error.message : String(error),
        url: new URL(request.url).pathname,
      });
    },
    onRequest: (request, ctx) => {
      calls.push({ ctx, kind: "request", url: new URL(request.url).pathname });
    },
    onResponse: (response, request, ctx) => {
      calls.push({
        ctx,
        kind: "response",
        status: response.status,
        url: new URL(request.url).pathname,
      });
    },
  };
}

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
        page: renderPage(h("main", null, "hooks page")),
        title: "hooks",
      };
    },
    ...overrides,
  };
}

async function startFakeServer(
  module: ServerEntryModule,
  setup?: (root: string) => Promise<void>,
): Promise<Server> {
  const root = await mkdtemp(join(tmpdir(), "kamski-dev-hooks-"));
  await setup?.(root);
  const config = resolveConfig({});
  const state: DevState = {
    config,
    feeds: new Map(),
    hasError: false,
    hasNotfound: false,
    module,
    pages: createRouter([{ pattern: "/live", value: "/live" }]),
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

describe("dev page hooks with a fake entry module", () => {
  it("fires onRequest and onResponse for a page request with the app ctx", async () => {
    const calls: RecordedHook[] = [];
    const module = fakeModule({
      getCtx: async () => {
        await Promise.resolve();
        return { greeting: "ctx-hi" };
      },
      hooks: recordingHooks(calls),
    });
    const server = await startFakeServer(module);
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("hooks page");
      expect(calls).toEqual([
        { ctx: { greeting: "ctx-hi" }, kind: "request", url: "/live" },
        { ctx: { greeting: "ctx-hi" }, kind: "response", status: 200, url: "/live" },
      ]);
    } finally {
      await closeServer(server);
    }
  });

  it("passes an undefined ctx when the entry has no getCtx", async () => {
    const calls: RecordedHook[] = [];
    const module = fakeModule({ hooks: recordingHooks(calls) });
    const server = await startFakeServer(module);
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
      expect(res.status).toBe(200);
      await res.text();
      expect(calls.map((call) => call.kind)).toEqual(["request", "response"]);
      expect(calls[0]?.ctx).toBeUndefined();
      expect(calls[1]?.ctx).toBeUndefined();
    } finally {
      await closeServer(server);
    }
  });

  it("does not fire page hooks when the backend answers the request", async () => {
    const calls: RecordedHook[] = [];
    const module = fakeModule({
      executeBackend: async () => {
        await Promise.resolve();
        return new Response("backend", { status: 200 });
      },
      hooks: recordingHooks(calls),
    });
    const server = await startFakeServer(module);
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("backend");
      expect(calls).toEqual([]);
    } finally {
      await closeServer(server);
    }
  });

  it("fires onError instead of onResponse when page rendering throws", async () => {
    const calls: RecordedHook[] = [];
    const module = fakeModule({
      hooks: recordingHooks(calls),
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        throw new Error("render blew up");
      },
    });
    const server = await startFakeServer(module);
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
      expect(res.status).toBe(500);
      await res.text();
      expect(calls).toEqual([
        { ctx: undefined, kind: "request", url: "/live" },
        { ctx: undefined, kind: "error", message: "render blew up", url: "/live" },
      ]);
    } finally {
      await closeServer(server);
    }
  });

  it("fires hooks for the not-found fallthrough with the 404 response", async () => {
    const calls: RecordedHook[] = [];
    const module = fakeModule({ hooks: recordingHooks(calls) });
    const server = await startFakeServer(module);
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/other`);
      expect(res.status).toBe(404);
      await res.text();
      expect(calls.map((call) => call.kind)).toEqual(["request", "response"]);
      expect(calls[0]?.url).toBe("/other");
      expect(calls[1]?.status).toBe(404);
    } finally {
      await closeServer(server);
    }
  });

  it("fires hooks for static files and missing assets in dev", async () => {
    const calls: RecordedHook[] = [];
    const module = fakeModule({ hooks: recordingHooks(calls) });
    const server = await startFakeServer(module, async (root) => {
      await mkdir(join(root, "public"), { recursive: true });
      await writeFile(join(root, "public", "style.css"), "body { color: red; }");
      await mkdir(join(root, "assets"), { recursive: true });
      await writeFile(join(root, "assets", "client.js"), "export {};");
    });
    try {
      const css = await fetch(`http://127.0.0.1:${portOf(server)}/style.css`);
      expect(css.status).toBe(200);
      expect(css.headers.get("content-type")).toBe("text/css; charset=utf-8");
      expect(await css.text()).toBe("body { color: red; }");
      const js = await fetch(`http://127.0.0.1:${portOf(server)}/assets/client.js`);
      expect(js.status).toBe(200);
      expect(await js.text()).toBe("export {};");
      const missing = await fetch(`http://127.0.0.1:${portOf(server)}/assets/missing.js`);
      expect(missing.status).toBe(404);
      expect(await missing.text()).toBe("not found");
      expect(calls).toEqual([
        { ctx: undefined, kind: "request", url: "/style.css" },
        { ctx: undefined, kind: "response", status: 200, url: "/style.css" },
        { ctx: undefined, kind: "request", url: "/assets/client.js" },
        { ctx: undefined, kind: "response", status: 200, url: "/assets/client.js" },
        { ctx: undefined, kind: "request", url: "/assets/missing.js" },
        { ctx: undefined, kind: "response", status: 404, url: "/assets/missing.js" },
      ]);
    } finally {
      await closeServer(server);
    }
  });

  it("never resolves the ctx when the hooks declare no callbacks", async () => {
    const module = fakeModule({
      getCtx: async () => {
        await Promise.resolve();
        throw new Error("getCtx must not be called");
      },
      hooks: {},
    });
    const server = await startFakeServer(module);
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("hooks page");
    } finally {
      await closeServer(server);
    }
  });
});

const here = import.meta.dirname;
const miniHooks = join(here, "fixtures", "mini-hooks");

async function copyFixture(src: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

interface FixtureHookRecord {
  ctx: string;
  kind: "error" | "request" | "response";
  path: string;
  status?: number;
}

function hookLog(): FixtureHookRecord[] {
  const holder = globalThis as { kamskiHookLog?: FixtureHookRecord[] };
  return holder.kamskiHookLog ?? [];
}

function resetHookLog(): void {
  const holder = globalThis as { kamskiHookLog?: FixtureHookRecord[] };
  holder.kamskiHookLog = [];
}

describe("dev server hooks from a real server file", () => {
  let server: DevServer;
  let base = "";
  beforeAll(async () => {
    server = await startDevServer(await copyFixture(miniHooks), { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("fires the hooks exactly once for an endpoint request, from the dispatcher", async () => {
    resetHookLog();
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ greeting: "hello from ctx", status: "ok" });
    expect(hookLog()).toEqual([
      { ctx: "hello from ctx", kind: "request", path: "/api/health" },
      { ctx: "hello from ctx", kind: "response", path: "/api/health", status: 200 },
    ]);
  });

  it("fires the hooks for a page request in dev", async () => {
    resetHookLog();
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("hooks home: hello from ctx");
    expect(hookLog()).toEqual([
      { ctx: "hello from ctx", kind: "request", path: "/" },
      { ctx: "hello from ctx", kind: "response", path: "/", status: 200 },
    ]);
  });

  it("fires onError when a page load throws in dev", async () => {
    resetHookLog();
    const res = await fetch(`${base}/boom`);
    expect(res.status).toBe(500);
    await res.text();
    expect(hookLog()).toEqual([
      { ctx: "hello from ctx", kind: "request", path: "/boom" },
      { ctx: "hello from ctx", kind: "error", path: "/boom" },
    ]);
  });
});
