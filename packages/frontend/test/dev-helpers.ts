import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ServerEntryModule } from "../src/build/server-entry-module.ts";
import { resolveConfig } from "../src/config.ts";
import { createRequestHandler } from "../src/dev/dev-http.ts";
import type { DevContext, DevState } from "../src/dev/dev.ts";
import { createRouter } from "../src/routing/router.ts";

export function fakeModule(overrides: Partial<ServerEntryModule> = {}): ServerEntryModule {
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
    features: { endpointCount: 0, hasLoad: false },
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

export interface FakeServer {
  port: number;
  root: string;
  server: Server;
  workDir: string;
}

export interface StartFakeServerOptions {
  assetFiles?: Record<string, string>;
  feeds?: Map<string, string>;
  hasError?: boolean;
  hasNotfound?: boolean;
  pages?: readonly string[];
  publicFiles?: Record<string, string>;
  setup?(root: string): Promise<void>;
  statusError?: string;
  vite?: unknown;
}

export async function startFakeServer(
  module: ServerEntryModule,
  options: StartFakeServerOptions = {},
): Promise<FakeServer> {
  const root = await mkdtemp(join(tmpdir(), "kamski-dev-"));
  await options.setup?.(root);
  if (options.publicFiles !== undefined) {
    await mkdir(join(root, "public"), { recursive: true });
    await Promise.all(
      Object.entries(options.publicFiles).map(async ([name, body]) => {
        await mkdir(dirname(join(root, "public", name)), { recursive: true });
        await writeFile(join(root, "public", name), body);
      }),
    );
  }
  if (options.assetFiles !== undefined) {
    await mkdir(join(root, "assets"), { recursive: true });
    await Promise.all(
      Object.entries(options.assetFiles).map(async ([name, body]) => {
        await writeFile(join(root, "assets", name), body);
      }),
    );
  }
  const config = resolveConfig({});
  const state: DevState = {
    config,
    feeds: options.feeds ?? new Map(),
    hasError: options.hasError ?? false,
    hasNotfound: options.hasNotfound ?? false,
    module,
    pages: createRouter(
      (options.pages ?? ["/live"]).map((pattern) => ({ pattern, value: pattern })),
    ),
  };
  const workDir = join(root, ".kamski");
  const ctx: DevContext = {
    assetsDir: join(root, "assets"),
    bundleFile: join(root, "bundle.js"),
    clients: new Set(),
    config,
    pageCacheGeneration: "gen",
    root,
    stamp: 0,
    status: options.statusError === undefined ? { state } : { error: options.statusError },
    vite: (options.vite ?? null) as DevContext["vite"],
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
    workDir,
  };
  const server = createServer(createRequestHandler(ctx));
  await new Promise<void>((resolvePromise) => {
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  return { port: portOf(server), root, server, workDir };
}

export function portOf(server: Server): number {
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("server has no port");
  }
  return address.port;
}

export async function closeServer(server: { close(callback: () => void): void }): Promise<void> {
  await new Promise<void>((resolvePromise) => {
    server.close(() => {
      resolvePromise();
    });
  });
}

export async function rawRequest(port: number, request: string, waitMs = 200): Promise<string> {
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
      }, waitMs);
    });
    socket.on("error", rejectPromise);
    socket.setTimeout(3000, () => {
      socket.destroy();
      resolvePromise(collected);
    });
  });
  return data;
}
