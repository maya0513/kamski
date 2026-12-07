import { createServer, type Server } from "node:http";
import { connect } from "node:net";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { ServerEntryModule } from "../src/build.ts";
import { resolveConfig } from "../src/config.ts";
import { createRequestHandler } from "../src/dev-http.ts";
import type { DevContext, DevState } from "../src/dev.ts";
import { renderPage } from "../src/render.ts";
import { createRouter } from "../src/router.ts";
import { h } from "preact";

/**
 * Dev-http の単体検証：生成エントリの代わりに偽のモジュールを差し、
 * 実 dev サーバでは作りにくい結果の組み合わせ（両方の描画関数が
 * skipped を返す等）を直接作る。
 */
function fakeModule(overrides: Partial<ServerEntryModule> = {}): ServerEntryModule {
  return {
    endpointList: [],
    executeBackend: async (request) => {
      await Promise.resolve();
      const seen = request.headers.get("set-cookie");
      return seen === null
        ? null
        : new Response("backend", { headers: { "x-seen": seen }, status: 200 });
    },
    features: { endpointCount: 0, hasLoad: false },
    hooks: null,
    middleware: null,
    openApiDocument: null,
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
      return { skipped: true };
    },
    ...overrides,
  };
}

async function startFakeServer(module: ServerEntryModule, hasNotfound = false): Promise<Server> {
  const root = await mkdtemp(join(tmpdir(), "kamski-dev-http-"));
  const config = resolveConfig({});
  const state: DevState = {
    config,
    hasNotfound,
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

async function rawRequest(port: number, request: string): Promise<string> {
  const data = await new Promise<string>((resolvePromise, rejectPromise) => {
    const socket = connect(port, "127.0.0.1", () => {
      socket.write(request);
    });
    let collected = "";
    socket.on("data", (chunk) => {
      collected += chunk.toString();
      setTimeout(() => {
        socket.destroy();
        resolvePromise(collected);
      }, 200);
    });
    socket.on("error", rejectPromise);
    socket.setTimeout(3000, () => {
      socket.destroy();
      resolvePromise(collected);
    });
  });
  return data;
}

describe("createRequestHandler with a fake entry module", () => {
  let server: Server;
  beforeAll(async () => {
    server = await startFakeServer(fakeModule());
  });
  afterAll(async () => {
    await new Promise<void>((resolvePromise) => {
      server.close(() => {
        resolvePromise();
      });
    });
  });

  it("answers a plain 404 when both render functions skip the page", async () => {
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("not found");
  });

  it("joins repeated request headers before handing the request to the backend", async () => {
    const raw = await rawRequest(
      portOf(server),
      "GET /anything HTTP/1.1\r\nHost: 127.0.0.1\r\nSet-Cookie: a=1\r\nSet-Cookie: b=2\r\nConnection: close\r\n\r\n",
    );
    expect(raw).toContain("200");
    expect(raw).toContain("x-seen: a=1, b=2");
  });
});

describe("createRequestHandler notfound page", () => {
  it("renders the 404 page when load reports notFound", async () => {
    const module = fakeModule({
      renderRoute: async (pattern) => {
        await Promise.resolve();
        return pattern === "/404"
          ? {
              meta: undefined,
              page: renderPage(h("main", null, "nf-body")),
              title: "nf",
            }
          : { notfound: true };
      },
    });
    const server = await startFakeServer(module, true);
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
      expect(res.status).toBe(404);
      expect(await res.text()).toContain("nf-body");
    } finally {
      await new Promise<void>((resolvePromise) => {
        server.close(() => {
          resolvePromise();
        });
      });
    }
  });
});
