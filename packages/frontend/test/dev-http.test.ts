import { createServer, type Server } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { ServerEntryModule } from "../src/build/server-entry-module.ts";
import { resolveConfig } from "../src/config.ts";
import { createRequestHandler } from "../src/dev/dev-http.ts";
import type { DevContext } from "../src/dev/dev.ts";
import { renderPage } from "../src/render/render.ts";
import { AsyncBoundary, renderPageStream } from "../src/render/stream.ts";
import { h } from "preact";
import {
  closeServer,
  fakeModule as fakeModuleBase,
  portOf,
  rawRequest,
  startFakeServer,
} from "./dev-helpers.ts";

function fakeModule(overrides: Partial<ServerEntryModule> = {}): ServerEntryModule {
  return fakeModuleBase({
    executeBackend: async (request) => {
      await Promise.resolve();
      const { pathname } = new URL(request.url);
      if (pathname === "/api/chunked") {
        const encoder = new TextEncoder();
        return new Response(
          new ReadableStream<Uint8Array>({
            start: (controller): void => {
              controller.enqueue(encoder.encode("chunk-one/"));
              controller.enqueue(encoder.encode("chunk-two"));
              controller.close();
            },
          }),
        );
      }
      if (pathname === "/api/blank") {
        return new Response(null, { status: 204 });
      }
      if (pathname === "/api/blank-stream") {
        return new Response(
          new ReadableStream<Uint8Array>({
            start: (controller): void => {
              controller.close();
            },
          }),
        );
      }
      const seen = request.headers.get("set-cookie");
      return seen === null
        ? null
        : new Response("backend", { headers: { "x-seen": seen }, status: 200 });
    },
    ...overrides,
  });
}

describe("createRequestHandler with a fake entry module", () => {
  let server: Server;
  beforeAll(async () => {
    ({ server } = await startFakeServer(fakeModule()));
  });
  afterAll(async () => {
    await closeServer(server);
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

  it("streams multi-chunk backend bodies and ends empty ones cleanly", async () => {
    const chunked = await fetch(`http://127.0.0.1:${portOf(server)}/api/chunked`);
    expect(chunked.status).toBe(200);
    expect(await chunked.text()).toBe("chunk-one/chunk-two");
    const blank = await fetch(`http://127.0.0.1:${portOf(server)}/api/blank`);
    expect(blank.status).toBe(204);
    expect(await blank.text()).toBe("");
    const blankStream = await fetch(`http://127.0.0.1:${portOf(server)}/api/blank-stream`);
    expect(blankStream.status).toBe(200);
    expect(await blankStream.text()).toBe("");
  });
});

describe("createRequestHandler error page", () => {
  it("renders the _500 page when rendering throws and the app has one", async () => {
    const module = fakeModule({
      renderRoute: async (pattern) => {
        await Promise.resolve();
        return pattern === "/500"
          ? {
              meta: undefined,
              page: renderPage(h("main", null, "dev-error-body")),
              title: "err",
            }
          : { skipped: true };
      },
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        throw new Error("dev render boom");
      },
    });
    const { server } = await startFakeServer(module, { hasError: true });
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("dev-error-body");
    } finally {
      await closeServer(server);
    }
  });

  it("answers a text 500 when the _500 route skips rendering", async () => {
    const module = fakeModule({
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        throw new Error("dev render boom");
      },
    });
    const { server } = await startFakeServer(module, { hasError: true });
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
      expect(res.status).toBe(500);
      expect(await res.text()).toBe("dev render boom");
    } finally {
      await closeServer(server);
    }
  });

  it("answers a text 500 when the _500 page itself throws", async () => {
    const module = fakeModule({
      renderRoute: async (pattern) => {
        await Promise.resolve();
        if (pattern === "/500") {
          throw new Error("error page boom");
        }
        return { skipped: true };
      },
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        throw new Error("dev render boom");
      },
    });
    const { server } = await startFakeServer(module, { hasError: true });
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
      expect(res.status).toBe(500);
      expect(await res.text()).toBe("dev render boom");
    } finally {
      await closeServer(server);
    }
  });

  it("answers a text 500 when rendering throws and the app has no _500 page", async () => {
    const module = fakeModule({
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        throw new Error("dev render boom");
      },
    });
    const { server } = await startFakeServer(module);
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
      expect(res.status).toBe(500);
      expect(await res.text()).toBe("dev render boom");
    } finally {
      await closeServer(server);
    }
  });
});

describe("createRequestHandler without a built state", () => {
  it("answers a text 500 when handling fails before any build state exists", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-dev-http-"));
    const config = resolveConfig({});
    const ctx: DevContext = {
      assetsDir: join(root, "assets"),
      bundleFile: join(root, "bundle.js"),
      clients: new Set(),
      config,
      pageCacheGeneration: "gen",
      root,
      stamp: 0,
      status: { error: "build failed" },
      vite: null,
      workersVariants: 0,
      contentDirs: [],
      stats: {
        broadcasts: 0,
        builds: 0,
        building: false,
        dirty: false,
        watchBatches: 0,
        watchFailures: 0,
      },
      workDir: join(root, ".kamski"),
    };
    const server = createServer(createRequestHandler(ctx));
    await new Promise<void>((resolvePromise) => {
      server.listen(0, "127.0.0.1", resolvePromise);
    });
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/@vite/client`);
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("Cannot read properties of null");
    } finally {
      await closeServer(server);
    }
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
    const { server } = await startFakeServer(module, { hasNotfound: true });
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
      expect(res.status).toBe(404);
      expect(await res.text()).toContain("nf-body");
    } finally {
      await closeServer(server);
    }
  });

  it("streams a page progressively in dev instead of collecting it", async () => {
    const module = fakeModule({
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        return {
          stream: {
            body: renderPageStream(
              h(AsyncBoundary, {
                children: async () => {
                  await sleep(60);
                  return h("p", null, "dev streamed content");
                },
                fallback: h("p", null, "dev stream waiting"),
              }),
            ),
            meta: undefined,
            title: "dev stream",
          },
        };
      },
    });
    const { server } = await startFakeServer(module);
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/live`);
      expect(res.status).toBe(200);
      const decoder = new TextDecoder();
      let received = "",
        shellArrivedFirst = false;
      for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
        received += decoder.decode(chunk, { stream: true });
        if (received.includes("dev stream waiting") && !received.includes("dev streamed content")) {
          shellArrivedFirst = true;
        }
      }
      expect(shellArrivedFirst).toBe(true);
      expect(received).toContain("dev streamed content");
      expect(received).toContain("/@vite/client");
    } finally {
      await closeServer(server);
    }
  });
});
