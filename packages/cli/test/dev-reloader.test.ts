import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { startDevServer } from "../src/dev/dev.ts";
import type * as DevWatch from "../src/dev/dev-watch.ts";
import { closeServer } from "./dev-helpers.ts";

interface Gate {
  promise: Promise<void>;
  release(): void;
}

function makeGate(): Gate {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  return {
    promise,
    release: (): void => {
      resolve(undefined);
    },
  };
}

const mocks = vi.hoisted(() => {
  class FakeWatcher {
    handlers = new Map<string, ((...args: never[]) => void)[]>();
    watched: Record<string, string[]> = {};

    getWatched(): Record<string, string[]> {
      return this.watched;
    }

    on(event: string, handler: (...args: never[]) => void): void {
      const list = this.handlers.get(event) ?? [];
      list.push(handler);
      this.handlers.set(event, list);
    }

    emit(event: string, ...args: unknown[]): void {
      for (const handler of this.handlers.get(event) ?? []) {
        handler(...(args as never[]));
      }
    }
  }
  return {
    FakeWatcher,
    buildGate: null as Gate | null,
    buildNotify: [] as (boolean | undefined)[],
    snapshotError: null as Error | null,
    snapshotHook: null as (() => void) | null,
    viteCloseCalls: 0,
    viteCloseError: null as Error | null,
    viteCreateError: null as Error | null,
    watcher: null as InstanceType<typeof FakeWatcher> | null,
    watcherNeverReady: false,
  };
});

vi.mock("@prefresh/vite", () => ({
  default: async (): Promise<object> => {
    await Promise.resolve();
    return {};
  },
}));

vi.mock("vite", () => ({
  createLogger: (): object => ({ warn: (): void => {} }),
  createServer: async (config: { root: string }): Promise<object> => {
    await Promise.resolve();
    if (mocks.viteCreateError !== null) {
      throw mocks.viteCreateError;
    }
    const watcher = new mocks.FakeWatcher();
    watcher.watched = mocks.watcherNeverReady ? {} : { [config.root]: [] };
    mocks.watcher = watcher;
    return {
      close: async (): Promise<void> => {
        mocks.viteCloseCalls += 1;
        await Promise.resolve();
        if (mocks.viteCloseError !== null) {
          throw mocks.viteCloseError;
        }
      },
      moduleGraph: { getModulesByFile: (): undefined => undefined },
      watcher,
    };
  },
}));

vi.mock("../src/build/framework-paths.ts", () => ({
  frameworkAlias: (): [] => [],
  frameworkEntries: (): object => ({}),
  PREACT_DEDUPE: [],
}));

vi.mock("../src/server/cloudflare-files.ts", () => ({
  prepareWorkDir: async (): Promise<null> => {
    await Promise.resolve();
    return null;
  },
  restoreCloudflareState: async (): Promise<void> => {
    await Promise.resolve();
  },
}));

vi.mock("../src/dev/dev-build.ts", () => ({
  buildPass: async (_ctx: unknown, notify?: boolean): Promise<void> => {
    mocks.buildNotify.push(notify);
    if (mocks.buildGate !== null) {
      await mocks.buildGate.promise;
    }
  },
}));

vi.mock("../src/dev/dev-http.ts", () => ({
  createRequestHandler: (): (() => void) => (): void => {},
}));

vi.mock("../src/dev/dev-watch.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof DevWatch>();
  return {
    ...actual,
    snapshotSources: async (
      ctx: Parameters<typeof actual.snapshotSources>[0],
    ): Promise<Map<string, string>> => {
      if (mocks.snapshotError !== null) {
        throw mocks.snapshotError;
      }
      mocks.snapshotHook?.();
      return actual.snapshotSources(ctx);
    },
  };
});

async function makeApp(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kamski-dev-reloader-"));
  await mkdir(join(root, "routes"), { recursive: true });
  await mkdir(join(root, "islands"), { recursive: true });
  await writeFile(join(root, "routes", "index.tsx"), "route v1");
  await writeFile(join(root, "islands", "Counter.tsx"), "island v1");
  return root;
}

function emit(event: string, file: string): void {
  mocks.watcher?.emit("all", event, file);
}

async function flushDebounce(): Promise<void> {
  await new Promise((resolvePromise) => {
    setTimeout(resolvePromise, 200);
  });
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolvePromise) => {
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  const address = server.address() as { port: number };
  await new Promise<void>((resolvePromise) => {
    server.close(() => {
      resolvePromise();
    });
  });
  return address.port;
}

async function listenOn(port: number): Promise<Server> {
  const server = createServer();
  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once("error", rejectPromise);
    server.listen(port, "127.0.0.1", resolvePromise);
  });
  return server;
}

describe("dev reloader", () => {
  beforeEach(() => {
    mocks.buildGate = null;
    mocks.buildNotify = [];
    mocks.snapshotError = null;
    mocks.snapshotHook = null;
    mocks.viteCloseCalls = 0;
    mocks.viteCloseError = null;
    mocks.viteCreateError = null;
    mocks.watcher = null;
    mocks.watcherNeverReady = false;
  });
  it("rebuilds without a reload broadcast for island-only edits", async () => {
    const app = await makeApp();
    const server = await startDevServer(app, { port: 0 });
    try {
      const islandFile = join(app, "islands", "Counter.tsx");
      await writeFile(islandFile, "island v2 with more bytes");
      emit("change", islandFile);
      await flushDebounce();
      expect(mocks.buildNotify).toEqual([undefined, false]);
      emit("change", islandFile);
      await flushDebounce();
      expect(mocks.buildNotify).toEqual([undefined, false]);
      await writeFile(islandFile, "island v3 with even more bytes");
      emit("unlink", islandFile);
      emit("add", islandFile);
      await flushDebounce();
      expect(mocks.buildNotify).toEqual([undefined, false, false]);
      const routeFile = join(app, "routes", "index.tsx");
      await writeFile(routeFile, "route v2 with more bytes");
      emit("change", routeFile);
      await flushDebounce();
      expect(mocks.buildNotify).toEqual([undefined, false, false, true]);
      emit("change", join(app, "public", "app.js"));
      await flushDebounce();
      expect(mocks.buildNotify).toEqual([undefined, false, false, true]);
      expect(server.stats.watchBatches).toBe(4);
    } finally {
      await server.close();
    }
  });

  it("queues edits made during a build and merges their notify flags", async () => {
    const app = await makeApp();
    const server = await startDevServer(app, { port: 0 });
    try {
      const routeFile = join(app, "routes", "index.tsx");
      const islandFile = join(app, "islands", "Counter.tsx");
      const firstGate = makeGate();
      mocks.buildGate = firstGate;
      await writeFile(routeFile, "route v2 with more bytes");
      emit("change", routeFile);
      await flushDebounce();
      expect(mocks.buildNotify).toEqual([undefined, true]);
      await writeFile(islandFile, "island v2 with more bytes");
      emit("change", islandFile);
      await flushDebounce();
      expect(server.stats.dirty).toBe(true);
      mocks.buildGate = null;
      firstGate.release();
      await flushDebounce();
      expect(mocks.buildNotify).toEqual([undefined, true, false]);
      const secondGate = makeGate();
      mocks.buildGate = secondGate;
      await writeFile(islandFile, "island v3 with even more bytes");
      emit("change", islandFile);
      await flushDebounce();
      await writeFile(routeFile, "route v3 with even more bytes");
      emit("change", routeFile);
      await flushDebounce();
      await writeFile(islandFile, "island v4 with still more bytes");
      emit("change", islandFile);
      await flushDebounce();
      mocks.buildGate = null;
      secondGate.release();
      await flushDebounce();
      expect(mocks.buildNotify).toEqual([undefined, true, false, false, true]);
    } finally {
      await server.close();
    }
  });

  it("keeps serving when a convention directory is replaced by a file", async () => {
    const app = await makeApp();
    const server = await startDevServer(app, { port: 0 });
    try {
      await rm(join(app, "routes"), { force: true, recursive: true });
      await writeFile(join(app, "routes"), "not a directory");
      emit("unlinkDir", join(app, "routes"));
      emit("add", join(app, "routes"));
      await flushDebounce();
      expect(server.stats.watchFailures).toBeGreaterThanOrEqual(1);
      expect(mocks.buildNotify).toEqual([undefined]);
      await rm(join(app, "routes"));
      await mkdir(join(app, "routes"), { recursive: true });
      await writeFile(join(app, "routes", "index.tsx"), "route restored with more bytes");
      emit("addDir", join(app, "routes"));
      emit("add", join(app, "routes", "index.tsx"));
      await flushDebounce();
      expect(mocks.buildNotify).toEqual([undefined, true]);
    } finally {
      await server.close();
    }
  });

  it("resyncs on watcher ready to catch edits made during the initial scan", async () => {
    const app = await makeApp();
    mocks.snapshotHook = () => {
      mocks.snapshotHook = null;
      mocks.watcher?.emit("ready");
    };
    const server = await startDevServer(app, { port: 0 });
    try {
      mocks.snapshotHook = null;
      await flushDebounce();
      expect(mocks.buildNotify).toEqual([undefined]);
      await writeFile(join(app, "routes", "index.tsx"), "route v2 with more bytes");
      await writeFile(join(app, "routes", "added.tsx"), "added route");
      await rm(join(app, "islands", "Counter.tsx"));
      mocks.watcher?.emit("ready");
      await flushDebounce();
      await flushDebounce();
      expect(mocks.buildNotify).toEqual([undefined, true]);
      mocks.snapshotError = new Error("resync exploded");
      mocks.watcher?.emit("ready");
      await flushDebounce();
      expect(server.stats.watchFailures).toBeGreaterThanOrEqual(1);
      mocks.snapshotError = null;
    } finally {
      await server.close();
    }
  });

  it("records watcher errors", async () => {
    const app = await makeApp();
    const server = await startDevServer(app, { port: 0 });
    try {
      mocks.watcher?.emit("error", new Error("watch exploded"));
      expect(server.stats.watchFailures).toBe(1);
    } finally {
      await server.close();
    }
  });
});

describe("dev server startup cleanup", () => {
  beforeEach(() => {
    mocks.buildGate = null;
    mocks.buildNotify = [];
    mocks.snapshotError = null;
    mocks.snapshotHook = null;
    mocks.viteCloseCalls = 0;
    mocks.viteCloseError = null;
    mocks.viteCreateError = null;
    mocks.watcher = null;
    mocks.watcherNeverReady = false;
  });

  it("starts even when the watcher never reports watched paths", async () => {
    const app = await makeApp();
    mocks.watcherNeverReady = true;
    const server = await startDevServer(app, { port: 0 });
    try {
      expect(server.port).toBeGreaterThan(0);
      expect(mocks.buildNotify).toEqual([undefined]);
    } finally {
      await server.close();
    }
  }, 30_000);

  it("closes the vite server when the port is already in use", async () => {
    const app = await makeApp();
    const blocker = await listenOn(0);
    const { port } = blocker.address() as { port: number };
    try {
      await expect(startDevServer(app, { port })).rejects.toThrow(/EADDRINUSE/u);
      expect(mocks.viteCloseCalls).toBe(1);
    } finally {
      await closeServer(blocker);
    }
  });

  it("closes vite and http when the initial snapshot fails", async () => {
    const app = await makeApp();
    const port = await freePort();
    mocks.snapshotError = new Error("snapshot exploded");
    await expect(startDevServer(app, { port })).rejects.toThrow("snapshot exploded");
    expect(mocks.viteCloseCalls).toBe(1);
    const rebound = await listenOn(port);
    await closeServer(rebound);
  });

  it("closes http when vite server creation fails", async () => {
    const app = await makeApp();
    const port = await freePort();
    mocks.viteCreateError = new Error("vite exploded");
    await expect(startDevServer(app, { port })).rejects.toThrow("vite exploded");
    expect(mocks.viteCloseCalls).toBe(0);
    const rebound = await listenOn(port);
    await closeServer(rebound);
  });

  it("keeps the original error when vite close also fails", async () => {
    const app = await makeApp();
    const blocker = await listenOn(0);
    const { port } = blocker.address() as { port: number };
    mocks.viteCloseError = new Error("close exploded");
    try {
      await expect(startDevServer(app, { port })).rejects.toThrow(/EADDRINUSE/u);
      expect(mocks.viteCloseCalls).toBe(1);
    } finally {
      await closeServer(blocker);
    }
  });
});
