import { createServer, type Server } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { startDevServer } from "../src/dev/dev.ts";
import { devTestState } from "../src/dev/dev-test-state.ts";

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

const mocks = vi.hoisted(() => ({
  buildGate: null as Gate | null,
  buildNotify: [] as (boolean | undefined)[],
  snapshotCalls: 0,
  snapshotImpl: null as (() => Promise<Map<string, string>>) | null,
  viteCloseCalls: 0,
  viteCloseError: null as Error | null,
  viteCreateError: null as Error | null,
}));

vi.mock("@prefresh/vite", () => ({
  default: async (): Promise<object> => {
    await Promise.resolve();
    return {};
  },
}));

vi.mock("vite-plus", () => ({
  createServer: async (): Promise<object> => {
    await Promise.resolve();
    if (mocks.viteCreateError !== null) {
      throw mocks.viteCreateError;
    }
    return {
      close: async (): Promise<void> => {
        mocks.viteCloseCalls += 1;
        await Promise.resolve();
        if (mocks.viteCloseError !== null) {
          throw mocks.viteCloseError;
        }
      },
    };
  },
}));

vi.mock("../src/build/prepare-build.ts", () => ({
  loadAppConfig: async (): Promise<object> => {
    await Promise.resolve();
    return { islandsDir: "islands" };
  },
}));

vi.mock("../src/build/framework-paths.ts", () => ({
  frameworkAlias: (): [] => [],
  frameworkEntries: (): object => ({}),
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
  const actual = await importOriginal<{
    isIslandOnlyChange: unknown;
    snapshotsEqual: unknown;
  }>();
  return {
    ...actual,
    snapshotSources: async (): Promise<Map<string, string>> => {
      mocks.snapshotCalls += 1;
      if (mocks.snapshotImpl === null) {
        return new Map();
      }
      return mocks.snapshotImpl();
    },
  };
});

const routeFile = "/app/routes/index.tsx",
  islandFile = "/app/islands/Counter.tsx";

function snapshot(route: string, island: string): Map<string, string> {
  return new Map([
    [routeFile, route],
    [islandFile, island],
  ]);
}

function queueSnapshots(maps: Map<string, string>[]): void {
  let last = new Map<string, string>();
  mocks.snapshotImpl = async (): Promise<Map<string, string>> => {
    await Promise.resolve();
    const map = maps.shift() ?? last;
    last = map;
    return map;
  };
}

async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(1);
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

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolvePromise) => {
    server.close(() => {
      resolvePromise();
    });
  });
}

describe("dev reloader", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.buildGate = null;
    mocks.buildNotify = [];
    mocks.snapshotCalls = 0;
    mocks.snapshotImpl = null;
    mocks.viteCloseCalls = 0;
    mocks.viteCloseError = null;
    mocks.viteCreateError = null;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not broadcast for an island-only edit queued during a build", async () => {
    queueSnapshots([
      snapshot("r1", "i1"),
      snapshot("r2", "i1"),
      snapshot("r2", "i2"),
      snapshot("r3", "i2"),
      snapshot("r3", "i3"),
      snapshot("r4", "i3"),
    ]);
    const server = await startDevServer("/app", { port: 0 });
    try {
      const firstGate = makeGate();
      mocks.buildGate = firstGate;
      await vi.advanceTimersByTimeAsync(300);
      expect(mocks.buildNotify).toEqual([undefined, true]);
      await vi.advanceTimersByTimeAsync(300);
      expect(devTestState(server).dirty).toBe(true);
      mocks.buildGate = null;
      firstGate.release();
      await flush();
      expect(mocks.buildNotify).toEqual([undefined, true, false]);
      const secondGate = makeGate();
      mocks.buildGate = secondGate;
      await vi.advanceTimersByTimeAsync(300);
      await vi.advanceTimersByTimeAsync(300);
      await vi.advanceTimersByTimeAsync(300);
      mocks.buildGate = null;
      secondGate.release();
      await flush();
      expect(mocks.buildNotify).toEqual([undefined, true, false, true, true]);
    } finally {
      await server.close();
    }
  });

  it("skips polls while a snapshot is still being taken", async () => {
    queueSnapshots([snapshot("r1", "i1")]);
    const server = await startDevServer("/app", { port: 0 });
    try {
      const gate = makeGate();
      mocks.snapshotImpl = async (): Promise<Map<string, string>> => {
        await gate.promise;
        return snapshot("r1", "i1");
      };
      const callsBefore = mocks.snapshotCalls;
      await vi.advanceTimersByTimeAsync(900);
      expect(mocks.snapshotCalls).toBe(callsBefore + 1);
      expect(devTestState(server).pollSkips).toBe(2);
      expect(devTestState(server).polls).toBe(0);
      gate.release();
      await flush();
      expect(devTestState(server).polls).toBe(1);
      queueSnapshots([snapshot("r1", "i1")]);
      await vi.advanceTimersByTimeAsync(300);
      expect(mocks.snapshotCalls).toBe(callsBefore + 2);
      expect(devTestState(server).polls).toBe(2);
      await vi.advanceTimersByTimeAsync(300);
      expect(devTestState(server).polls).toBe(3);
    } finally {
      await server.close();
    }
  });
});

describe("dev server startup cleanup", () => {
  beforeEach(() => {
    mocks.buildGate = null;
    mocks.buildNotify = [];
    mocks.snapshotCalls = 0;
    mocks.snapshotImpl = null;
    mocks.viteCloseCalls = 0;
    mocks.viteCloseError = null;
    mocks.viteCreateError = null;
  });

  it("closes the vite server when the port is already in use", async () => {
    const blocker = await listenOn(0);
    const { port } = blocker.address() as { port: number };
    try {
      await expect(startDevServer("/app", { port })).rejects.toThrow(/EADDRINUSE/u);
      expect(mocks.viteCloseCalls).toBe(1);
    } finally {
      await closeServer(blocker);
    }
  });

  it("closes vite and http when the initial snapshot fails", async () => {
    const port = await freePort();
    mocks.snapshotImpl = async (): Promise<Map<string, string>> => {
      await Promise.resolve();
      throw new Error("snapshot exploded");
    };
    await expect(startDevServer("/app", { port })).rejects.toThrow("snapshot exploded");
    expect(mocks.viteCloseCalls).toBe(1);
    const rebound = await listenOn(port);
    await closeServer(rebound);
  });

  it("closes http when vite server creation fails", async () => {
    const port = await freePort();
    mocks.viteCreateError = new Error("vite exploded");
    await expect(startDevServer("/app", { port })).rejects.toThrow("vite exploded");
    expect(mocks.viteCloseCalls).toBe(0);
    const rebound = await listenOn(port);
    await closeServer(rebound);
  });

  it("keeps the original error when vite close also fails", async () => {
    const blocker = await listenOn(0);
    const { port } = blocker.address() as { port: number };
    mocks.viteCloseError = new Error("close exploded");
    try {
      await expect(startDevServer("/app", { port })).rejects.toThrow(/EADDRINUSE/u);
      expect(mocks.viteCloseCalls).toBe(1);
    } finally {
      await closeServer(blocker);
    }
  });
});
