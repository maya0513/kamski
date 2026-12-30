import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { renderPage, requestCtx, type ServerEntryModule } from "@kamski-js/frontend/internal";
import { startDevServer, type DevServer } from "./dev/dev.ts";

import { h } from "preact";
import { copyFixture } from "./fixture.test-helpers.ts";
import {
  closeServer,
  fakeModule as fakeModuleBase,
  portOf,
  startFakeServer,
} from "./dev.test-helpers.ts";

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
  return fakeModuleBase({
    renderRuntimeRoute: async () => {
      await Promise.resolve();
      return {
        meta: undefined,
        page: renderPage(h("main", null, "hooks page")),
        title: "hooks",
      };
    },
    ...overrides,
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
    const { server } = await startFakeServer(module);
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("hooks page");
      expect(calls).toMatchObject([
        { ctx: { greeting: "ctx-hi" }, kind: "request", url: "/live" },
        { ctx: { greeting: "ctx-hi" }, kind: "response", status: 200, url: "/live" },
      ]);
      const seenCtx = calls[0]?.ctx as { afterBestEffort: unknown; log: unknown };
      expect([typeof seenCtx.afterBestEffort, typeof seenCtx.log]).toEqual([
        "function",
        "function",
      ]);
    } finally {
      await closeServer(server);
    }
  });

  it("passes an undefined ctx when the entry has no getCtx", async () => {
    const calls: RecordedHook[] = [];
    const module = fakeModule({ hooks: recordingHooks(calls) });
    const { server } = await startFakeServer(module);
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
    const { server } = await startFakeServer(module);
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
    const { server } = await startFakeServer(module);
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
    const { server } = await startFakeServer(module);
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
    const { server } = await startFakeServer(module, {
      assetFiles: { "client.js": "export {};" },
      publicFiles: { "style.css": "body { color: red; }" },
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
});

describe("dev page hooks edges", () => {
  it("reports page after failures through onAfterError", async () => {
    const failures: string[] = [];
    const base = { greeting: "ctx-hi" };
    const module = fakeModule({
      getCtx: async () => {
        await Promise.resolve();
        return base;
      },
      hooks: {
        onAfterError: (error) => {
          failures.push(error instanceof Error ? error.message : String(error));
        },
      },
      renderRuntimeRoute: async (...args) => {
        await Promise.resolve();
        const request = args.at(3) as Request;
        requestCtx(base, request).afterBestEffort(() => {
          throw new Error("dev cleanup failed");
        });
        return {
          meta: undefined,
          page: renderPage(h("main", null, "hooks page")),
          title: "hooks",
        };
      },
    });
    const { server } = await startFakeServer(module);
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
      expect(res.status).toBe(200);
      await res.text();
      await new Promise((resolvePromise) => {
        setTimeout(resolvePromise, 20);
      });
      expect(failures).toEqual(["dev cleanup failed"]);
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
    const { server } = await startFakeServer(module);
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("hooks page");
    } finally {
      await closeServer(server);
    }
  });
});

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
    server = await startDevServer(await copyFixture("mini-hooks"), { port: 0 });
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
