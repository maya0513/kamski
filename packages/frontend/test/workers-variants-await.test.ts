import { describe, expect, it, vi } from "vite-plus/test";
import type { KamskiConfig } from "../src/config.ts";
import {
  buildWorkersVariantBundle,
  prepareWorkersVariants,
  writeVariantCheckFiles,
  type WorkersVariantPair,
} from "../src/build/workers-variants.ts";

const fsState = vi.hoisted(() => {
  const calls: unknown[][] = [],
    gates = new Map<string, { promise: Promise<void>; release(): void }>(),
    arm = (key: string): void => {
      const { promise, resolve } = Promise.withResolvers<undefined>();
      gates.set(key, {
        promise,
        release: (): void => {
          resolve(undefined);
        },
      });
    },
    wait = async (key: string): Promise<void> => {
      const gate = gates.get(key);
      if (gate !== undefined) {
        await gate.promise;
      }
    };
  return { arm, calls, gates, wait };
});

vi.mock("node:fs", () => ({
  existsSync: (): boolean => true,
}));

vi.mock("node:fs/promises", () => ({
  mkdir: async (...args: unknown[]): Promise<void> => {
    fsState.calls.push(["mkdir", ...args]);
    await fsState.wait(`mkdir:${String(args[0])}`);
  },
  readdir: async (dir: string): Promise<{ isDirectory(): boolean; name: string }[]> => {
    await Promise.resolve();
    if (dir.endsWith("/lib")) {
      return [
        { isDirectory: (): boolean => false, name: "kernel.ts" },
        { isDirectory: (): boolean => false, name: "kernel.workers.ts" },
      ];
    }
    return [{ isDirectory: (): boolean => true, name: "lib" }];
  },
  readFile: async (...args: unknown[]): Promise<string> => {
    fsState.calls.push(["readFile", ...args]);
    await Promise.resolve();
    return "entry source";
  },
  rm: async (...args: unknown[]): Promise<void> => {
    fsState.calls.push(["rm", ...args]);
    await Promise.resolve();
  },
  writeFile: async (...args: unknown[]): Promise<void> => {
    fsState.calls.push(["writeFile", ...args]);
    await fsState.wait(`writeFile:${String(args[0])}`);
  },
}));

const pair: WorkersVariantPair = {
  base: "/app/lib/kernel.ts",
  baseRelative: "lib/kernel.ts",
  variant: "/app/lib/kernel.workers.ts",
  variantRelative: "lib/kernel.workers.ts",
};

async function expectPending(promise: Promise<unknown>): Promise<void> {
  let settled = false;
  const observed = promise.then(() => {
    settled = true;
  });
  expect(observed).toBeInstanceOf(Promise);
  await new Promise<void>((resolvePromise) => {
    setTimeout(resolvePromise, 0);
  });
  expect(settled).toBe(false);
}

function release(key: string): void {
  fsState.gates.get(key)?.release();
  fsState.gates.delete(key);
}

describe("workers variant file writing", () => {
  it("waits for mkdir and every check file write", async () => {
    fsState.calls.length = 0;
    fsState.arm("mkdir:/work/variant-checks");
    fsState.arm("writeFile:/work/variant-checks/lib-kernel.ts");
    const writing = writeVariantCheckFiles({ pairs: [pair], workDir: "/work" });
    await expectPending(writing);
    expect(fsState.calls).toContainEqual(["mkdir", "/work/variant-checks", { recursive: true }]);
    release("mkdir:/work/variant-checks");
    await expectPending(writing);
    release("writeFile:/work/variant-checks/lib-kernel.ts");
    await writing;
  });

  it("waits for check files before returning prepared pairs", async () => {
    fsState.arm("mkdir:/work/variant-checks");
    const config = {
      endpointsDir: "endpoints",
      feedsDir: "feeds",
      islandsDir: "islands",
      outDir: "dist",
      routesDir: "routes",
    } as unknown as KamskiConfig;
    const preparing = prepareWorkersVariants({ config, root: "/app", workDir: "/work" });
    await expectPending(preparing);
    release("mkdir:/work/variant-checks");
    await expect(preparing).resolves.toEqual([
      {
        base: "/app/lib/kernel.ts",
        baseRelative: "lib/kernel.ts",
        variant: "/app/lib/kernel.workers.ts",
        variantRelative: "lib/kernel.workers.ts",
      },
    ]);
  });

  it("waits for the entry write, bundle build, and declaration write", async () => {
    fsState.calls.length = 0;
    fsState.arm("writeFile:/work/entry-server.workers.tsx");
    fsState.arm("writeFile:/work/server/entry-server.workers.d.ts");
    const { promise: buildGate, resolve: releaseBuild } = Promise.withResolvers<undefined>(),
      built: unknown[][] = [];
    const building = buildWorkersVariantBundle({
      buildBundle: async (...args: unknown[]): Promise<readonly string[]> => {
        built.push(args);
        await buildGate;
        return ["entry-server.workers.js"];
      },
      entry: "/work/entry-server.tsx",
      frameworkInternal: "/fw/internal.ts",
      pairs: [pair],
      workDir: "/work",
    });
    await expectPending(building);
    expect(built).toEqual([]);
    release("writeFile:/work/entry-server.workers.tsx");
    await expectPending(building);
    expect(built).toHaveLength(1);
    expect(built[0]?.[0]).toBe("/work/entry-server.workers.tsx");
    expect(built[0]?.[2]).toBe(false);
    expect(
      fsState.calls.some(
        (call) => call[0] === "writeFile" && call[1] === "/work/server/entry-server.workers.d.ts",
      ),
    ).toBe(false);
    releaseBuild(undefined);
    await expectPending(building);
    release("writeFile:/work/server/entry-server.workers.d.ts");
    await expect(building).resolves.toEqual(["entry-server.workers.js"]);
    expect(fsState.calls).toContainEqual([
      "writeFile",
      "/work/entry-server.workers.tsx",
      "entry source",
    ]);
  });
});
