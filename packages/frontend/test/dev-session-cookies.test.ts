import { mkdtemp } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createMemorySessionStore,
  createSessionManager,
  type SessionManager,
} from "@kamski-js/backend";
import { h } from "preact";
import { describe, expect, it, vi } from "vite-plus/test";
import type { ServerEntryModule } from "../src/build/build.ts";
import { resolveConfig } from "../src/config.ts";
import { createRequestHandler } from "../src/dev/dev-http.ts";
import type { DevContext, DevState } from "../src/dev/dev.ts";
import { renderPage } from "../src/render/render.ts";
import { AsyncBoundary, renderPageStream } from "../src/render/stream.ts";
import { createRouter } from "../src/routing/router.ts";

const T0 = 1_700_000_000_000;

interface Data {
  userId: string;
}

function sessions(): SessionManager<Data> {
  return createSessionManager<Data>({
    secret: "test-secret",
    slidingExpiration: true,
    store: createMemorySessionStore<Data>(),
    ttlSeconds: 3600,
  });
}

function fakeModule(overrides: Partial<ServerEntryModule> = {}): ServerEntryModule {
  return {
    endpointList: [],
    enumerateStaticPaths: async () => {
      await Promise.resolve();
      return {};
    },
    executeBackend: async () => {
      await Promise.resolve();
      return null;
    },
    features: { endpointCount: 0, hasLoad: true },
    hooks: null,
    middleware: null,
    openApiDocument: null,
    pageModes: {},
    renderAll: async () => {
      await Promise.resolve();
      return [];
    },
    renderFeeds: async () => {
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

async function startServer(module: ServerEntryModule, hasError = false): Promise<Server> {
  const root = await mkdtemp(join(tmpdir(), "kamski-dev-cookies-")),
    config = resolveConfig({}),
    state: DevState = {
      config,
      feeds: new Map(),
      hasError,
      hasNotfound: false,
      module,
      pages: createRouter([{ pattern: "/account", value: "/account" }]),
    },
    ctx: DevContext = {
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
    },
    server = createServer(createRequestHandler(ctx));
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

async function close(server: Server): Promise<void> {
  await new Promise<void>((resolvePromise) => {
    server.close(() => {
      resolvePromise();
    });
  });
}

async function renewedPair(
  manager: SessionManager<Data>,
  now: ReturnType<typeof vi.spyOn>,
): Promise<string> {
  const { setCookie } = await manager.createSession({ userId: "7" });
  now.mockReturnValue(T0 + 2000 * 1000);
  return setCookie.slice(0, setCookie.indexOf(";"));
}

function expectRenewalCookies(res: Response, pair: string): void {
  const cookies = res.headers.getSetCookie();
  expect(cookies).toHaveLength(2);
  expect(cookies[0]).toContain(`${pair};`);
  expect(cookies[0]).toContain("Max-Age=3600");
  expect(cookies[1]).toContain("kamski_csrf=");
}

describe("queued session cookies on dev responses", () => {
  it("attaches renewal cookies to the dev 500 response when load throws", async () => {
    const manager = sessions(),
      now = vi.spyOn(Date, "now").mockReturnValue(T0),
      server = await startServer(
        fakeModule({
          renderRuntimeRoute: async (...args) => {
            await manager.readSession(args[3]);
            throw new Error("load failed");
          },
        }),
      );
    try {
      const pair = await renewedPair(manager, now),
        res = await fetch(`http://127.0.0.1:${portOf(server)}/account`, {
          headers: { cookie: pair },
        });
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("load failed");
      expectRenewalCookies(res, pair);
    } finally {
      now.mockRestore();
      await close(server);
    }
  });

  it("attaches renewal cookies to the custom dev 500 page", async () => {
    const manager = sessions(),
      now = vi.spyOn(Date, "now").mockReturnValue(T0),
      server = await startServer(
        fakeModule({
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
          renderRuntimeRoute: async (...args) => {
            await manager.readSession(args[3]);
            throw new Error("load failed");
          },
        }),
        true,
      );
    try {
      const pair = await renewedPair(manager, now),
        res = await fetch(`http://127.0.0.1:${portOf(server)}/account`, {
          headers: { cookie: pair },
        });
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("dev-error-body");
      expectRenewalCookies(res, pair);
    } finally {
      now.mockRestore();
      await close(server);
    }
  });

  it("attaches renewal cookies when the backend entry throws", async () => {
    const manager = sessions(),
      now = vi.spyOn(Date, "now").mockReturnValue(T0),
      server = await startServer(
        fakeModule({
          executeBackend: async (request) => {
            await manager.readSession(request);
            throw new Error("backend failed");
          },
        }),
      );
    try {
      const pair = await renewedPair(manager, now),
        res = await fetch(`http://127.0.0.1:${portOf(server)}/account`, {
          headers: { cookie: pair },
        });
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("backend failed");
      expectRenewalCookies(res, pair);
    } finally {
      now.mockRestore();
      await close(server);
    }
  });

  it("attaches renewal cookies when middleware throws after reading the session", async () => {
    const manager = sessions(),
      now = vi.spyOn(Date, "now").mockReturnValue(T0),
      server = await startServer(
        fakeModule({
          middleware: async (request) => {
            await manager.readSession(request);
            throw new Error("middleware failed");
          },
        }),
      );
    try {
      const pair = await renewedPair(manager, now),
        res = await fetch(`http://127.0.0.1:${portOf(server)}/account`, {
          headers: { cookie: pair },
        });
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("middleware failed");
      expectRenewalCookies(res, pair);
    } finally {
      now.mockRestore();
      await close(server);
    }
  });
});

describe("queued session cookies on dev success and stream responses", () => {
  it("attaches renewal cookies to a dev 404 after middleware reads the session", async () => {
    const manager = sessions(),
      now = vi.spyOn(Date, "now").mockReturnValue(T0),
      server = await startServer(
        fakeModule({
          middleware: async (request, run) => {
            await manager.readSession(request);
            return run();
          },
        }),
      );
    try {
      const pair = await renewedPair(manager, now),
        res = await fetch(`http://127.0.0.1:${portOf(server)}/missing`, {
          headers: { cookie: pair },
        });
      expect(res.status).toBe(404);
      expectRenewalCookies(res, pair);
    } finally {
      now.mockRestore();
      await close(server);
    }
  });

  it("attaches renewal cookies to a directly returned backend response", async () => {
    const manager = sessions(),
      now = vi.spyOn(Date, "now").mockReturnValue(T0),
      server = await startServer(
        fakeModule({
          executeBackend: async (request) => {
            await manager.readSession(request);
            return new Response("backend", { status: 200 });
          },
        }),
      );
    try {
      const pair = await renewedPair(manager, now),
        res = await fetch(`http://127.0.0.1:${portOf(server)}/api/thing`, {
          headers: { cookie: pair },
        });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("backend");
      expectRenewalCookies(res, pair);
    } finally {
      now.mockRestore();
      await close(server);
    }
  });

  it("attaches renewal cookies to a streaming dev page", async () => {
    const manager = sessions(),
      now = vi.spyOn(Date, "now").mockReturnValue(T0),
      server = await startServer(
        fakeModule({
          renderRuntimeRoute: async (...args) => {
            await manager.readSession(args[3]);
            return {
              stream: {
                body: renderPageStream(
                  h(AsyncBoundary, {
                    children: async () => h("p", null, "dev streamed content"),
                    fallback: h("p", null, "dev stream waiting"),
                  }),
                ),
                meta: undefined,
                title: "dev stream",
              },
            };
          },
        }),
      );
    try {
      const pair = await renewedPair(manager, now),
        res = await fetch(`http://127.0.0.1:${portOf(server)}/account`, {
          headers: { cookie: pair },
        });
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("dev streamed content");
      expectRenewalCookies(res, pair);
    } finally {
      now.mockRestore();
      await close(server);
    }
  });

  it("ends the response when a backend stream fails after the first chunk", async () => {
    const encoder = new TextEncoder();
    let pulls = 0;
    const server = await startServer(
      fakeModule({
        executeBackend: async () => {
          await Promise.resolve();
          return new Response(
            new ReadableStream<Uint8Array>({
              pull: (controller): void => {
                pulls += 1;
                if (pulls === 1) {
                  controller.enqueue(encoder.encode("first-chunk"));
                } else {
                  controller.error(new Error("stream failed"));
                }
              },
            }),
            { status: 200 },
          );
        },
      }),
    );
    try {
      const res = await fetch(`http://127.0.0.1:${portOf(server)}/api/stream`);
      expect(res.status).toBe(200);
      await expect(res.text()).resolves.toContain("first-chunk");
    } finally {
      await close(server);
    }
  });
});
