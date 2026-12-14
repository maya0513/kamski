import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { startDevServer } from "../src/dev/dev.ts";
import type * as DevWatch from "../src/dev/dev-watch.ts";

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
    buildError: null as Error | null,
    buildGate: null as Gate | null,
    validateGate: null as Gate | null,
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
    if (mocks.buildError !== null) {
      throw mocks.buildError;
    }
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
    validateConventionDirs: async (
      ctx: Parameters<typeof actual.validateConventionDirs>[0],
    ): Promise<void> => {
      if (mocks.validateGate !== null) {
        await mocks.validateGate.promise;
      }
      await actual.validateConventionDirs(ctx);
    },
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

describe("dev reloader classification edges", () => {
  beforeEach(() => {
    mocks.buildError = null;
    mocks.buildGate = null;
    mocks.buildNotify = [];
    mocks.snapshotError = null;
    mocks.snapshotHook = null;
    mocks.validateGate = null;
    mocks.viteCloseCalls = 0;
    mocks.viteCloseError = null;
    mocks.viteCreateError = null;
    mocks.watcher = null;
    mocks.watcherNeverReady = false;
  });
  it("classifies vanished and atomically replaced files", async () => {
    const app = await makeApp();
    const server = await startDevServer(app, { port: 0 });
    try {
      emit("change", join(app, "routes", "ghost.tsx"));
      await flushDebounce();
      expect(mocks.buildNotify).toEqual([undefined]);
      const islandFile = join(app, "islands", "Counter.tsx");
      await writeFile(islandFile, "island v2 with more bytes");
      emit("unlink", islandFile);
      emit("change", islandFile);
      await flushDebounce();
      expect(mocks.buildNotify).toEqual([undefined, false]);
      const routeFile = join(app, "routes", "index.tsx");
      emit("change", routeFile);
      await rm(routeFile);
      await flushDebounce();
      expect(mocks.buildNotify).toEqual([undefined, false, true]);
    } finally {
      await server.close();
    }
  });

  it("records build failures from watcher-triggered rebuilds", async () => {
    const app = await makeApp();
    const server = await startDevServer(app, { port: 0 });
    try {
      mocks.buildError = new Error("rebuild exploded");
      const routeFile = join(app, "routes", "index.tsx");
      await writeFile(routeFile, "route v2 with more bytes");
      emit("change", routeFile);
      await flushDebounce();
      expect(server.stats.watchFailures).toBeGreaterThanOrEqual(1);
      mocks.buildError = null;
    } finally {
      await server.close();
    }
  });

  it("drops queued batches when closed during classification", async () => {
    const app = await makeApp();
    const server = await startDevServer(app, { port: 0 });
    const routeFile = join(app, "routes", "index.tsx");
    await writeFile(routeFile, "route v2 with more bytes");
    const gate = makeGate();
    mocks.validateGate = gate;
    mocks.snapshotError = new Error("resync disabled");
    emit("change", routeFile);
    await flushDebounce();
    await writeFile(routeFile, "route v3 with even more bytes");
    emit("change", routeFile);
    await flushDebounce();
    const closing = server.close();
    mocks.validateGate = null;
    mocks.snapshotError = null;
    gate.release();
    await closing;
    await flushDebounce();
    expect(mocks.buildNotify).toEqual([undefined, true]);
  });

  it("clears a pending debounce timer on close", async () => {
    const app = await makeApp();
    const server = await startDevServer(app, { port: 0 });
    emit("change", join(app, "routes", "index.tsx"));
    await server.close();
    await flushDebounce();
    expect(mocks.buildNotify).toEqual([undefined]);
  });
});
