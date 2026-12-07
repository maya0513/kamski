import { createServer, type Server } from "node:http";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { h } from "preact";
import type { ServerEntryModule } from "../src/build/build.ts";
import { resolveConfig } from "../src/config.ts";
import { createRequestHandler } from "../src/dev/dev-http.ts";
import type { DevContext, DevState } from "../src/dev/dev.ts";
import { renderPage } from "../src/render/render.ts";
import { createRouter } from "../src/routing/router.ts";

/**
 * Dev とランタイムの配信規則の一致の検証：エンドポイントの判定
 * 順序と、_middleware のページ処理への適用を、偽の生成エントリで
 * 直接確かめる（dev-http.test.ts と同じ手法）。
 */
function fakeModule(overrides: Partial<ServerEntryModule> = {}): ServerEntryModule {
  return {
    endpointList: [],
    executeBackend: async () => {
      await Promise.resolve();
      return null;
    },
    features: { endpointCount: 0, hasLoad: false },
    hooks: null,
    middleware: null,
    openApiDocument: null,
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
): Promise<Server> {
  const root = await mkdtemp(join(tmpdir(), "kamski-dev-align-"));
  await mkdir(join(root, "public"), { recursive: true });
  await Promise.all(
    Object.entries(publicFiles).map(async ([name, body]) => {
      await writeFile(join(root, "public", name), body);
    }),
  );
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
    // 静的配信は GET／HEAD だけ：HEAD は配信し、POST はページ側へ落ちて 404。
    const head = await fetch(`http://127.0.0.1:${portOf(server)}/only.txt`, { method: "HEAD" });
    expect(head.status).toBe(200);
    const post = await fetch(`http://127.0.0.1:${portOf(server)}/only.txt`, { method: "POST" });
    expect(post.status).toBe(404);
  });
});
