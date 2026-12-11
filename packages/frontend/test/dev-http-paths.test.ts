import { createServer, type Server } from "node:http";
import { connect } from "node:net";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import type { ServerEntryModule } from "../src/build/build.ts";
import { resolveConfig } from "../src/config.ts";
import type { DevContext, DevState } from "../src/dev/dev.ts";
import { createRequestHandler } from "../src/dev/dev-http.ts";
import { renderPage } from "../src/render/render.ts";
import { createRouter } from "../src/routing/router.ts";
import { h } from "preact";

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
      return { skipped: true };
    },
    ...overrides,
  };
}

interface StartedServer {
  server: Server;
  port: number;
  workDir: string;
}

async function startFakeServer(
  module: ServerEntryModule,
  options: { hasError?: boolean; vite?: unknown } = {},
): Promise<StartedServer> {
  const root = await mkdtemp(join(tmpdir(), "kamski-dev-http-"));
  const config = resolveConfig({});
  const state: DevState = {
    config,
    feeds: new Map(),
    hasError: options.hasError ?? false,
    hasNotfound: false,
    module,
    pages: createRouter([{ pattern: "/live", value: "/live" }]),
  };
  const workDir = join(root, ".kamski");
  const ctx: DevContext = {
    assetsDir: join(root, "assets"),
    bundleFile: join(root, "bundle.js"),
    clients: new Set(),
    config,
    root,
    stamp: 0,
    status: { state },
    vite: (options.vite ?? null) as DevContext["vite"],
    workersVariants: 0,
    workDir,
  };
  const server = createServer(createRequestHandler(ctx));
  await new Promise<void>((resolvePromise) => {
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("server has no port");
  }
  return { port: address.port, server, workDir };
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolvePromise) => {
    server.close(() => {
      resolvePromise();
    });
  });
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

describe("createRequestHandler path handling", () => {
  it("serves a page for a trailing-slash URL", async () => {
    const module = fakeModule({
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        return {
          meta: undefined,
          page: renderPage(h("main", null, "live-body")),
          title: "live",
        };
      },
    });
    const { server, port } = await startFakeServer(module);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/live/`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("live-body");
    } finally {
      await closeServer(server);
    }
  });

  it("answers the reload endpoint with a no-cache event stream header", async () => {
    const { server, port } = await startFakeServer(fakeModule());
    try {
      const raw = await rawRequest(
        port,
        "GET /__kamski/reload HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
      );
      expect(raw).toContain("cache-control: no-cache");
      expect(raw).toContain("content-type: text/event-stream");
    } finally {
      await closeServer(server);
    }
  });

  it("delegates island directory requests to vite", async () => {
    const vite = {
      middlewares: (
        _req: unknown,
        res: {
          writeHead(status: number, headers: Record<string, string>): void;
          end(body: string): void;
        },
      ): void => {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("vite-served");
      },
      transformRequest: async () => {
        await Promise.resolve();
        return { code: "" };
      },
    };
    const { server, port } = await startFakeServer(fakeModule(), { vite });
    try {
      const res = await fetch(`http://127.0.0.1:${port}/islands/Counter.tsx`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("vite-served");
    } finally {
      await closeServer(server);
    }
  });

  it("serves an island module through the vite transform", async () => {
    const vite = {
      middlewares: (_req: unknown, _res: unknown, next: () => void): void => {
        next();
      },
      transformRequest: async () => {
        await Promise.resolve();
        return { code: "island-code" };
      },
    };
    const { server, port, workDir } = await startFakeServer(fakeModule(), { vite });
    try {
      await mkdir(workDir, { recursive: true });
      await writeFile(join(workDir, "entry-island-abc.tsx"), "export default 1;");
      const res = await fetch(`http://127.0.0.1:${port}/assets/islands/abc.js`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("island-code");
      const head = await fetch(`http://127.0.0.1:${port}/assets/islands/abc.js`, {
        method: "HEAD",
      });
      expect(head.status).toBe(200);
      await head.text();
      const post = await fetch(`http://127.0.0.1:${port}/assets/islands/abc.js`, {
        method: "POST",
      });
      expect(post.status).toBe(404);
      await post.text();
    } finally {
      await closeServer(server);
    }
  });
});

describe("createRequestHandler error page details", () => {
  it("renders the /500 route with the dev loader when rendering throws", async () => {
    const calls: string[] = [];
    const module = fakeModule({
      renderRoute: async (pattern) => {
        await Promise.resolve();
        calls.push(pattern);
        if (pattern !== "/500") {
          return { skipped: true };
        }
        return {
          meta: undefined,
          page: {
            bodyHtml: "<main>dev-error-body</main>",
            islands: [
              {
                id: 0,
                name: "Badge",
                props: "{}",
                src: "/assets/islands/Badge.js",
                trigger: "load",
              },
            ],
          },
          title: "err",
        };
      },
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        throw new Error("dev render boom");
      },
    });
    const { server, port, workDir } = await startFakeServer(module, { hasError: true });
    try {
      const res = await fetch(`http://127.0.0.1:${port}/live`);
      expect(res.status).toBe(500);
      const html = await res.text();
      expect(html).toContain("dev-error-body");
      expect(html).toContain(`src="/@fs/${join(workDir, "entry-client.tsx")}"`);
      expect(html).not.toContain('src="/assets/client.js"');
      expect(calls).toEqual(["/live", "/500"]);
    } finally {
      await closeServer(server);
    }
  });
});
