import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { buildApp } from "../src/build/build.ts";
import { scanFiles } from "../src/build/build-helpers.ts";
import { loadAppConfig } from "../src/build/prepare-build.ts";
import type { ServerEntryModule } from "../src/build/server-entry-module.ts";
import { createWorker, type Worker, type WorkerAssets } from "../src/server/cloudflare.ts";
import { workerNameFor } from "../src/server/cloudflare-files.ts";
import { resolveConfig, type KamskiConfig } from "../src/config.ts";
import { workerEntrySource } from "../src/build/entry-sources.ts";
import { buildRouteManifest } from "../src/routing/manifest.ts";
import type { RuntimeEntry } from "../src/routing/runtime.ts";
import type { Middleware } from "../src/routing/middleware.ts";
import { startServer, type RuntimeServer } from "../src/server/node.ts";
import { copyFixture } from "./fixture-helpers.ts";
import { fakeEntry as fakeEntryBase, rendered } from "./runtime-helpers.ts";

const config: KamskiConfig = resolveConfig({ title: "cf test" });

function fakeEntry(overrides: Partial<RuntimeEntry> = {}): RuntimeEntry {
  return fakeEntryBase({
    executeBackend: async (request) => {
      await Promise.resolve();
      const { pathname } = new URL(request.url);
      return pathname === "/api/echo" && request.method === "POST"
        ? new Response("posted", { headers: { "x-api": "runtime" }, status: 201 })
        : null;
    },
    renderRuntimeRoute: async (pattern) => {
      await Promise.resolve();
      return pattern === "/live" ? rendered("live title", "live-body") : { skipped: true };
    },
    ...overrides,
  });
}

const denyMiddleware: Middleware = async () => {
  await Promise.resolve();
  return new Response("denied", { status: 403 });
};

const headerMiddleware: Middleware = async (_request, next) => {
  const response = await next();
  response.headers.set("x-mw", "yes");
  return response;
};

function mockAssets(files: Record<string, string>, calls: string[]): WorkerAssets {
  return {
    fetch: async (request: Request) => {
      await Promise.resolve();
      const path = new URL(request.url).pathname.slice(1);
      calls.push(path);
      const body = files[path];
      return body === undefined
        ? new Response("asset not found", { status: 404 })
        : new Response(body, { headers: { "content-type": "text/plain" }, status: 200 });
    },
  };
}

function fakeWorker(entry: RuntimeEntry, hasNotfound = true): Worker {
  return createWorker({
    config,
    entry,
    hasError: false,
    hasNotfound,
    pages: ["/live", "/static"],
  });
}
describe("workerEntrySource and workerNameFor", () => {
  it("generates the exact worker entry source", () => {
    const source = workerEntrySource({
      config: {
        endpointsDir: "endpoints",
        feedsDir: "feeds",
        imagesDir: "images",
        islandsDir: "islands",
        lang: "en",
        outDir: "dist",
        publicDir: "public",
        routesDir: "routes",
        contentFile: "kamski.content.ts",
        serverFile: "kamski.server.ts",
        title: "t",
      },
      frameworkCloudflare: "/fw/cloudflare.ts",
      hasError: true,
      hasNotfound: true,
      pages: ["/", "/live"],
    });
    expect(source).toBe(
      [
        "// kamski build が生成する Cloudflare Workers エントリ。型検査は利用者プロジェクト側で行う。",
        'import { createWorker } from "/fw/cloudflare.ts";',
        'import * as entry from "../server/entry-server.js";',
        "export default createWorker({",
        '  config: {"endpointsDir":"endpoints","feedsDir":"feeds","imagesDir":"images","islandsDir":"islands","lang":"en","outDir":"dist","publicDir":"public","routesDir":"routes","contentFile":"kamski.content.ts","serverFile":"kamski.server.ts","title":"t"},',
        "  entry,",
        "  feedPaths: [],",
        "  hasError: true,",
        "  hasNotfound: true,",
        '  pages: ["/","/live"],',
        "});",
        "",
      ].join("\n"),
    );
  });

  it("derives wrangler worker names from the project directory", () => {
    expect(workerNameFor("/x/app")).toBe("app");
    expect(workerNameFor("/x/My App")).toBe("my-app");
    expect(workerNameFor("/x/Basic_2")).toBe("basic-2");
    expect(workerNameFor("/x/___")).toBe("kamski-app");
    expect(workerNameFor("/x/---abc---")).toBe("abc");
    expect(workerNameFor("/x/a\u{1F600}b")).toBe("a-b");
  });
});
describe("createWorker (Cloudflare adapter)", () => {
  it("passes env through bindEnv and notifies the entry hooks", async () => {
    const seen: unknown[] = [],
      events: string[] = [],
      worker = fakeWorker(
        fakeEntry({
          bindEnv: (env) => {
            seen.push(env);
          },
          hooks: {
            onRequest: (request) => {
              events.push(`request ${request.method}`);
            },
            onResponse: (response) => {
              events.push(`response ${response.status}`);
            },
          },
        }),
      );
    const env = { ASSETS: mockAssets({}, []), GREETING: "hi" };
    const res = await worker.fetch(new Request("http://localhost/live"), env);
    await worker.fetch(new Request("http://localhost/live"), env);
    expect(res.status).toBe(200);
    expect(seen).toEqual([env, env]);
    expect(events).toEqual(["request GET", "response 200", "request GET", "response 200"]);
  });

  it("serves a static asset on the first candidate without dynamic handling", async () => {
    const calls: string[] = [];
    const worker = fakeWorker(fakeEntry({ middleware: headerMiddleware }));
    const res = await worker.fetch(new Request("http://localhost/static"), {
      ASSETS: mockAssets({ static: "asset-body" }, calls),
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("asset-body");
    expect(res.headers.get("x-mw")).toBe("yes");
    expect(calls).toEqual(["static"]);
  });

  it("probes index.html only for the root path", async () => {
    const calls: string[] = [];
    const worker = fakeWorker(fakeEntry());
    const res = await worker.fetch(new Request("http://localhost/"), {
      ASSETS: mockAssets({ "index.html": "home-asset" }, calls),
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("home-asset");
    expect(calls).toEqual(["index.html"]);
  });

  it("probes rel, rel.html and rel/index.html in order", async () => {
    const calls: string[] = [];
    const worker = fakeWorker(fakeEntry());
    const res = await worker.fetch(new Request("http://localhost/about"), {
      ASSETS: mockAssets({ "about/index.html": "about-asset" }, calls),
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("about-asset");
    expect(calls).toEqual(["about", "about.html", "about/index.html"]);
  });

  it("falls through to dynamic handling when every candidate misses", async () => {
    const calls: string[] = [];
    const worker = fakeWorker(fakeEntry());
    const res = await worker.fetch(new Request("http://localhost/missing"), {
      ASSETS: mockAssets({}, calls),
    });
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("nf-body");
    expect(calls).toEqual(["missing", "missing.html", "missing/index.html"]);
  });

  it("works without an ASSETS binding, rendering dynamic pages only", async () => {
    const worker = fakeWorker(fakeEntry());
    const live = await worker.fetch(new Request("http://localhost/live"), {});
    expect(live.status).toBe(200);
    expect(await live.text()).toContain("live-body");
    const missing = await worker.fetch(new Request("http://localhost/static"), {});
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("nf-body");
  });

  it("answers a plain 404 when the app has no 404 page", async () => {
    const worker = fakeWorker(fakeEntry(), false);
    const res = await worker.fetch(new Request("http://localhost/static"), {});
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("not found");
  });

  it("does not probe assets for POST and honors the full endpoint Response", async () => {
    const calls: string[] = [];
    const worker = fakeWorker(fakeEntry());
    const res = await worker.fetch(new Request("http://localhost/api/echo", { method: "POST" }), {
      ASSETS: mockAssets({}, calls),
    });
    expect(res.status).toBe(201);
    expect(res.headers.get("x-api")).toBe("runtime");
    expect(await res.text()).toBe("posted");
    expect(calls).toEqual([]);
  });

  it("applies middleware to dynamic responses, including short-circuits", async () => {
    const worker = fakeWorker(fakeEntry({ middleware: headerMiddleware }));
    const res = await worker.fetch(new Request("http://localhost/live"), {});
    expect(res.status).toBe(200);
    expect(res.headers.get("x-mw")).toBe("yes");
    const denied = await fakeWorker(fakeEntry({ middleware: denyMiddleware })).fetch(
      new Request("http://localhost/live"),
      {},
    );
    expect(denied.status).toBe(403);
    expect(await denied.text()).toBe("denied");
  });
});
describe("createWorker asset miss cache", () => {
  it("caches asset misses so steady SSR requests skip the binding", async () => {
    const calls: string[] = [];
    const worker = fakeWorker(fakeEntry());
    const env = { ASSETS: mockAssets({}, calls) };
    const first = await worker.fetch(new Request("http://localhost/live"), env);
    expect(first.status).toBe(200);
    await first.text();
    expect(calls).toEqual(["live", "live.html", "live/index.html"]);
    const second = await worker.fetch(new Request("http://localhost/live"), env);
    expect(second.status).toBe(200);
    await second.text();
    expect(calls).toEqual(["live", "live.html", "live/index.html"]);
  });

  it("never probes the platform _headers or _redirects files", async () => {
    const calls: string[] = [];
    const worker = fakeWorker(fakeEntry());
    const env = { ASSETS: mockAssets({ _headers: "x", _redirects: "y" }, calls) };
    const headers = await worker.fetch(new Request("http://localhost/_headers"), env);
    expect(headers.status).toBe(404);
    await headers.text();
    const redirects = await worker.fetch(new Request("http://localhost/_redirects"), env);
    expect(redirects.status).toBe(404);
    await redirects.text();
    expect(calls).toEqual([]);
  });

  it("bounds the asset miss cache and tolerates concurrent duplicate misses", async () => {
    const calls: string[] = [];
    const worker = fakeWorker(fakeEntry());
    const env = { ASSETS: mockAssets({}, calls) };
    await Promise.all([
      worker.fetch(new Request("http://localhost/dup"), env),
      worker.fetch(new Request("http://localhost/dup"), env),
    ]);
    const afterDup = calls.length;
    await worker.fetch(new Request("http://localhost/dup"), env);
    expect(calls.length).toBe(afterDup);
    await Promise.all(
      Array.from({ length: 513 }, async (_, i) =>
        worker.fetch(new Request(`http://localhost/miss-${i}`), env),
      ),
    );
    const before = calls.length;
    await worker.fetch(new Request("http://localhost/dup"), env);
    expect(calls.length).toBeGreaterThan(before);
  });
});

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".md": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
};

async function readFileOrNull(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch {
    return null;
  }
}

describe("adapter parity (Node vs Cloudflare, same fixture app)", () => {
  let server: RuntimeServer;
  let worker: Worker;
  let workerEnv: { ASSETS: WorkerAssets };
  let base = "";
  beforeAll(async () => {
    const app = await copyFixture("mini-static");
    await buildApp(app);
    server = await startServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
    const appConfig = await loadAppConfig(app),
      manifest = buildRouteManifest(await scanFiles(join(app, appConfig.routesDir))),
      entry = (await import(
        pathToFileURL(join(app, ".kamski", "internal", "server", "entry-server.js")).href
      )) as ServerEntryModule,
      outDir = join(app, appConfig.outDir),
      assets: WorkerAssets = {
        fetch: async (request: Request) => {
          const path = new URL(request.url).pathname,
            body = await readFileOrNull(join(outDir, path.slice(1)));
          return body === null
            ? new Response("not found", { status: 404 })
            : new Response(new Uint8Array(body), {
                headers: {
                  "content-type": MIME_TYPES[extname(path)] ?? "application/octet-stream",
                },
                status: 200,
              });
        },
      };
    worker = createWorker({
      config: appConfig,
      entry,
      hasError: manifest.errorFile !== null,
      hasNotfound: manifest.notfoundFile !== null,
      pages: manifest.routes.map((r) => r.pattern),
    });
    workerEnv = { ASSETS: assets };
  }, 120_000);
  afterAll(async () => {
    await server.close();
  });

  const cases: { method: string; path: string; body?: string; headers?: Record<string, string> }[] =
    [
      { method: "GET", path: "/" },
      { method: "GET", path: "/robots.txt" },
      { method: "GET", path: "/about" },
      { method: "GET", path: "/live" },
      { method: "GET", path: "/users/7" },
      { method: "GET", path: "/users/42" },
      { method: "GET", path: "/blocked" },
      { method: "GET", path: "/missing" },
    ];
  function parityCase(c: {
    method: string;
    path: string;
    body?: string;
    headers?: Record<string, string>;
  }): void {
    it(`answers ${c.method} ${c.path} identically on both adapters`, async () => {
      const init: RequestInit = {
        method: c.method,
        ...(c.body === undefined ? {} : { body: c.body }),
        ...(c.headers === undefined ? {} : { headers: c.headers }),
      };
      const nodeRes = await fetch(`${base}${c.path}`, init);
      const workerRes = await worker.fetch(
        new Request(`http://localhost${c.path}`, init),
        workerEnv,
      );
      expect(workerRes.status).toBe(nodeRes.status);
      for (const name of ["content-type", "x-middleware"]) {
        expect(workerRes.headers.get(name)).toBe(nodeRes.headers.get(name));
      }
      expect(await workerRes.text()).toBe(await nodeRes.text());
    });
  }
  for (const c of cases) {
    parityCase(c);
  }

  it("answers HEAD / with 200 on both adapters (body is stripped by the serving layer)", async () => {
    const nodeRes = await fetch(`${base}/`, { method: "HEAD" });
    const workerRes = await worker.fetch(
      new Request("http://localhost/", { method: "HEAD" }),
      workerEnv,
    );
    expect(nodeRes.status).toBe(200);
    expect(workerRes.status).toBe(200);
    expect(workerRes.headers.get("content-type")).toBe(nodeRes.headers.get("content-type"));
    await workerRes.arrayBuffer();
  });
});
