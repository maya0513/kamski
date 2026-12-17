import { join } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import type { KamskiConfig } from "@kamski-js/frontend/internal";
import {
  buildWorkersVariantBundle,
  prepareWorkersVariants,
  writeVariantCheckFiles,
  type WorkersVariantPair,
} from "./build/workers-variants.ts";
import { expectPending } from "../../../scripts/test-helpers/async-helpers.ts";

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
    fsState.calls.push(["mkdir", String(args[0]).split("\\").join("/"), ...args.slice(1)]);
    await fsState.wait(`mkdir:${String(args[0]).split("\\").join("/")}`);
  },
  readdir: async (dir: string): Promise<{ isDirectory(): boolean; name: string }[] | string[]> => {
    await Promise.resolve();
    if (dir.split("\\").join("/").endsWith("/variant-checks")) {
      return [];
    }
    if (dir.split("\\").join("/").endsWith("/lib")) {
      return [
        { isDirectory: (): boolean => false, name: "kernel.ts" },
        { isDirectory: (): boolean => false, name: "kernel.workers.ts" },
      ];
    }
    return [{ isDirectory: (): boolean => true, name: "lib" }];
  },
  readFile: async (...args: unknown[]): Promise<string | Buffer> => {
    fsState.calls.push(["readFile", ...args]);
    await Promise.resolve();
    return args[1] === "utf8" ? "entry source" : Buffer.from("stale source");
  },
  rm: async (...args: unknown[]): Promise<void> => {
    fsState.calls.push(["rm", ...args]);
    await Promise.resolve();
  },
  writeFile: async (...args: unknown[]): Promise<void> => {
    fsState.calls.push(["writeFile", String(args[0]).split("\\").join("/"), ...args.slice(1)]);
    await fsState.wait(`writeFile:${String(args[0]).split("\\").join("/")}`);
  },
}));

const pair: WorkersVariantPair = {
  base: "/app/lib/kernel.ts",
  baseRelative: "lib/kernel.ts",
  variant: "/app/lib/kernel.workers.ts",
  variantRelative: "lib/kernel.workers.ts",
};

function release(key: string): void {
  fsState.gates.get(key)?.release();
  fsState.gates.delete(key);
}

describe("workers variant file writing", () => {
  it("waits for mkdir and every check file write", async () => {
    fsState.calls.length = 0;
    fsState.arm("mkdir:/work/internal/variant-checks");
    fsState.arm("writeFile:/work/internal/variant-checks/lib-kernel.ts");
    const writing = writeVariantCheckFiles({ pairs: [pair], workDir: "/work" });
    await expectPending(writing);
    expect(fsState.calls).toContainEqual([
      "mkdir",
      "/work/internal/variant-checks",
      { recursive: true },
    ]);
    release("mkdir:/work/internal/variant-checks");
    await expectPending(writing);
    release("writeFile:/work/internal/variant-checks/lib-kernel.ts");
    await writing;
  });

  it("waits for check files before returning prepared pairs", async () => {
    fsState.arm("mkdir:/work/internal/variant-checks");
    const config = {
      endpointsDir: "endpoints",
      feedsDir: "feeds",
      islandsDir: "islands",
      outDir: "dist",
      routesDir: "routes",
    } as unknown as KamskiConfig;
    const preparing = prepareWorkersVariants({ config, root: "/app", workDir: "/work" });
    await expectPending(preparing);
    release("mkdir:/work/internal/variant-checks");
    await expect(preparing).resolves.toEqual([
      {
        base: join("/app", "lib/kernel.ts"),
        baseRelative: "lib/kernel.ts",
        variant: join("/app", "lib/kernel.workers.ts"),
        variantRelative: "lib/kernel.workers.ts",
      },
    ]);
  });

  it("waits for the entry write and bundle build", async () => {
    fsState.calls.length = 0;
    fsState.arm("writeFile:/work/internal/entry-server.workers.tsx");
    const { promise: buildGate, resolve: releaseBuild } = Promise.withResolvers<undefined>(),
      built: unknown[][] = [];
    const building = buildWorkersVariantBundle({
      buildBundle: async (...args: unknown[]): Promise<readonly string[]> => {
        built.push(args);
        await buildGate;
        return ["entry-server.workers.js"];
      },
      entry: "/work/entry-server.tsx",
      pairs: [pair],
      workDir: "/work",
    });
    await expectPending(building);
    expect(built).toEqual([]);
    release("writeFile:/work/internal/entry-server.workers.tsx");
    await expectPending(building);
    expect(built).toHaveLength(1);
    expect(built[0]?.[0]).toBe(join("/work", "internal/entry-server.workers.tsx"));
    expect(built[0]?.[2]).toBe(false);
    releaseBuild(undefined);
    await expect(building).resolves.toEqual(["entry-server.workers.js"]);
    expect(fsState.calls).toContainEqual([
      "writeFile",
      "/work/internal/entry-server.workers.tsx",
      Buffer.from("entry source"),
    ]);
  });
});
