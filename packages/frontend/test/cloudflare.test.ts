import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { h } from "preact";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { buildApp, loadAppConfig, scanFiles, type ServerEntryModule } from "../src/build/build.ts";
import { createWorker, type Worker, type WorkerAssets } from "../src/server/cloudflare.ts";
import { frameworkCloudflarePath, workerNameFor } from "../src/server/cloudflare-files.ts";
import { resolveConfig, type KamskiConfig } from "../src/config.ts";
import { workerEntrySource, wranglerConfigSource } from "../src/build/server-entry.ts";
import { buildRouteManifest } from "../src/routing/manifest.ts";
import { renderPage } from "../src/render/render.ts";
import type { RuntimeEntry } from "../src/routing/runtime.ts";
import type { Middleware } from "../src/routing/middleware.ts";
import { startServer, type RuntimeServer } from "../src/server/server.ts";

const here = import.meta.dirname;
const miniV05 = join(here, "fixtures", "mini-v05");
const config: KamskiConfig = resolveConfig({ title: "cf test" });

async function copyFixture(src: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

function rendered(title: string, html: string) {
  return { meta: undefined, page: renderPage(h("main", null, html)), title };
}

function fakeEntry(overrides: Partial<RuntimeEntry> = {}): RuntimeEntry {
  return {
    executeBackend: async (request) => {
      await Promise.resolve();
      const { pathname } = new URL(request.url);
      return pathname === "/api/echo" && request.method === "POST"
        ? new Response("posted", { headers: { "x-api": "runtime" }, status: 201 })
        : null;
    },
    middleware: null,
    renderRoute: async () => {
      await Promise.resolve();
      return rendered("not found title", "nf-body");
    },
    renderRuntimeRoute: async (pattern) => {
      await Promise.resolve();
      return pattern === "/live" ? rendered("live title", "live-body") : { skipped: true };
    },
    ...overrides,
  };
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

describe("workerEntrySource and wranglerConfigSource", () => {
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
        '  config: {"endpointsDir":"endpoints","feedsDir":"feeds","imagesDir":"images","islandsDir":"islands","lang":"en","outDir":"dist","publicDir":"public","routesDir":"routes","serverFile":"kamski.server.ts","title":"t"},',
        "  entry,",
        "  hasError: true,",
        "  hasNotfound: true,",
        '  pages: ["/","/live"],',
        "});",
        "",
      ].join("\n"),
    );
  });

  it("generates the exact wrangler config", () => {
    expect(wranglerConfigSource({ assetsDir: "../../dist", name: "app" })).toBe(
      [
        "{",
        '  "assets": {',
        '    "binding": "ASSETS",',
        '    "directory": "../../dist",',
        '    "html_handling": "none",',
        '    "run_worker_first": true',
        "  },",
        '  "compatibility_date": "2025-01-01",',
        '  "main": "worker.ts",',
        '  "name": "app"',
        "}",
        "",
      ].join("\n"),
    );
  });

  it("resolves the framework cloudflare module next to the framework", async () => {
    const withTs = await mkdtemp(join(here, ".tmp-"));
    await writeFile(join(withTs, "cloudflare.ts"), "");
    expect(frameworkCloudflarePath(withTs)).toBe(join(withTs, "cloudflare.ts"));
    const withoutTs = await mkdtemp(join(here, ".tmp-"));
    expect(frameworkCloudflarePath(withoutTs)).toBe(join(withoutTs, "cloudflare.js"));
    expect(frameworkCloudflarePath()).toBe(join(here, "..", "src", "server", "cloudflare.ts"));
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
    expect(res.headers.get("x-mw")).toBeNull();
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
    const app = await copyFixture(miniV05);
    await buildApp(app);
    server = await startServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
    const appConfig = await loadAppConfig(app),
      manifest = buildRouteManifest(await scanFiles(join(app, appConfig.routesDir))),
      entry = (await import(
        pathToFileURL(join(app, ".kamski", "server", "entry-server.js")).href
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
    // Env はテスト側で保持し、fetch の第2引数として渡す。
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
