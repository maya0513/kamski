import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { loadAppConfig } from "../src/build/prepare-build.ts";
import {
  assertWorkersBundleFreeOfNodeBuiltins,
  findNodeSpecifiers,
  moduleRecorderPlugin,
  scanWorkersVariants,
  unusedVariantNotes,
  variantCheckSource,
  workersVariantPlugin,
  writeVariantCheckFiles,
  type WorkersVariantPair,
} from "../src/build/workers-variants.ts";
import { here } from "./fixture-helpers.ts";

async function makeTempApp(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kamski-variants-"));
  await Promise.all(
    Object.entries(files).map(async ([name, content]) => {
      const path = join(root, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
    }),
  );
  return root;
}

function configSource(options: Record<string, string>): string {
  const entries = Object.entries(options)
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    .join(", ");
  return `import { defineConfig } from ${JSON.stringify(join(here, "..", "src", "config.ts"))};\nexport default defineConfig({ ${entries} });\n`;
}

function checkPair(baseRelative: string): WorkersVariantPair {
  return {
    base: join("/app", baseRelative),
    baseRelative,
    variant: join("/app", baseRelative.replace(/\.ts$/u, ".workers.ts")),
    variantRelative: baseRelative.replace(/\.ts$/u, ".workers.ts"),
  };
}

const kernelPair: WorkersVariantPair = {
  base: "/app/lib/kernel.ts",
  baseRelative: "lib/kernel.ts",
  variant: "/app/lib/kernel.workers.ts",
  variantRelative: "lib/kernel.workers.ts",
};

describe("scanWorkersVariants", () => {
  it("collects pairs for ts and tsx modules in sorted order", async () => {
    const root = await makeTempApp({
      "lib/b.ts": "export const b = 1;\n",
      "lib/b.workers.ts": "export const b = 2;\n",
      "lib/a.tsx": "export const a = 1;\n",
      "lib/a.workers.tsx": "export const a = 2;\n",
      "lib/plain.ts": "export const p = 1;\n",
    });
    const pairs = await scanWorkersVariants({ config: await loadAppConfig(root), root });
    expect(pairs.map((pair) => pair.baseRelative)).toEqual(["lib/a.tsx", "lib/b.ts"]);
    expect(pairs[0]).toEqual({
      base: join(root, "lib", "a.tsx"),
      baseRelative: "lib/a.tsx",
      variant: join(root, "lib", "a.workers.tsx"),
      variantRelative: "lib/a.workers.tsx",
    });
  });

  it("ignores files whose workers infix is not the final extension", async () => {
    const root = await makeTempApp({
      "lib/fake.workers.ts.bak": "export const fake = 1;\n",
      "lib/fake.workers.tsx.map": "export const fake = 1;\n",
      "lib/ok.ts": "export const ok = 1;\n",
      "lib/ok.workers.ts": "export const ok = 2;\n",
    });
    const pairs = await scanWorkersVariants({ config: await loadAppConfig(root), root });
    expect(pairs.map((pair) => pair.baseRelative)).toEqual(["lib/ok.ts"]);
  });

  it("skips a dist directory even when it is not the output directory", async () => {
    const root = await makeTempApp({
      "dist/orphan.workers.ts": "export const orphan = 1;\n",
      "lib/ok.ts": "export const ok = 1;\n",
      "lib/ok.workers.ts": "export const ok = 2;\n",
    });
    const config = { ...(await loadAppConfig(root)), outDir: "build-output" };
    const pairs = await scanWorkersVariants({ config, root });
    expect(pairs.map((pair) => pair.baseRelative)).toEqual(["lib/ok.ts"]);
  });

  it("derives the base path from the final workers infix only", async () => {
    const root = await makeTempApp({
      "lib.workers.ts/kernel.ts": "export const kernel = 1;\n",
      "lib.workers.ts/kernel.workers.ts": "export const kernel = 2;\n",
    });
    const pairs = await scanWorkersVariants({ config: await loadAppConfig(root), root });
    expect(pairs.map((pair) => pair.baseRelative)).toEqual(["lib.workers.ts/kernel.ts"]);
    expect(pairs.map((pair) => pair.variantRelative)).toEqual(["lib.workers.ts/kernel.workers.ts"]);
  });

  it("skips node_modules, dist, coverage, public, test, dot directories and the work dir", async () => {
    const root = await makeTempApp({
      "node_modules/pkg/x.workers.ts": "export const x = 1;\n",
      "dist/x.workers.ts": "export const x = 1;\n",
      "coverage/x.workers.ts": "export const x = 1;\n",
      "public/x.workers.ts": "export const x = 1;\n",
      "test/x.workers.ts": "export const x = 1;\n",
      ".hidden/x.workers.ts": "export const x = 1;\n",
      ".kamski/x.workers.ts": "export const x = 1;\n",
      "lib/ok.ts": "export const ok = 1;\n",
      "lib/ok.workers.ts": "export const ok = 2;\n",
    });
    const pairs = await scanWorkersVariants({ config: await loadAppConfig(root), root });
    expect(pairs.map((pair) => pair.baseRelative)).toEqual(["lib/ok.ts"]);
  });

  it("skips nested node_modules, dist and dot directories", async () => {
    const root = await makeTempApp({
      "lib/node_modules/pkg/x.workers.ts": "export const x = 1;\n",
      "lib/dist/x.workers.ts": "export const x = 1;\n",
      "lib/.hidden/x.workers.ts": "export const x = 1;\n",
      "lib/ok.ts": "export const ok = 1;\n",
      "lib/ok.workers.ts": "export const ok = 2;\n",
    });
    const pairs = await scanWorkersVariants({ config: await loadAppConfig(root), root });
    expect(pairs.map((pair) => pair.baseRelative)).toEqual(["lib/ok.ts"]);
  });

  it("skips the configured outDir even when its name is not a default skip", async () => {
    const root = await makeTempApp({
      "kamski.config.ts": configSource({ outDir: "public" }),
      "public/x.workers.ts": "export const x = 1;\n",
      "lib/ok.ts": "export const ok = 1;\n",
      "lib/ok.workers.ts": "export const ok = 2;\n",
    });
    const pairs = await scanWorkersVariants({ config: await loadAppConfig(root), root });
    expect(pairs.map((pair) => pair.baseRelative)).toEqual(["lib/ok.ts"]);
  });

  it("rejects variants in every convention directory", async () => {
    await Promise.all(
      ["routes", "islands", "endpoints", "feeds"].map(async (dir) => {
        const root = await makeTempApp({
          [`${dir}/thing.ts`]: "export const thing = 1;\n",
          [`${dir}/thing.workers.ts`]: "export const thing = 2;\n",
        });
        await expect(
          scanWorkersVariants({ config: await loadAppConfig(root), root }),
        ).rejects.toThrow(`is inside the ${dir} directory ("${dir}")`);
      }),
    );
  });

  it("honors custom convention directory names", async () => {
    const root = await makeTempApp({
      "kamski.config.ts": configSource({ routesDir: "pages" }),
      "pages/thing.ts": "export const thing = 1;\n",
      "pages/thing.workers.ts": "export const thing = 2;\n",
    });
    await expect(scanWorkersVariants({ config: await loadAppConfig(root), root })).rejects.toThrow(
      'is inside the routes directory ("pages")',
    );
    const allowed = await makeTempApp({
      "kamski.config.ts": configSource({ routesDir: "pages" }),
      "routes/thing.ts": "export const thing = 1;\n",
      "routes/thing.workers.ts": "export const thing = 2;\n",
    });
    const pairs = await scanWorkersVariants({
      config: await loadAppConfig(allowed),
      root: allowed,
    });
    expect(pairs.map((pair) => pair.baseRelative)).toEqual(["routes/thing.ts"]);
  });

  it("rejects an orphan variant", async () => {
    const root = await makeTempApp({
      "lib/lonely.workers.ts": "export const lonely = 1;\n",
    });
    await expect(scanWorkersVariants({ config: await loadAppConfig(root), root })).rejects.toThrow(
      'workers variant "lib/lonely.workers.ts" has no base module',
    );
  });
});

interface FakeResolveContext {
  resolve(
    source: string,
    importer: string | undefined,
    options: { skipSelf: boolean },
  ): Promise<{ id: string } | null>;
}

interface ResolveOptions {
  attributes: Record<string, string>;
  custom: Record<string, unknown>;
  isEntry: boolean;
}

type ResolveIdHook = (
  this: FakeResolveContext,
  ...args: [source: string, importer: string | undefined, options: ResolveOptions]
) => Promise<string | null>;

type TransformHook = (code: string, id: string) => null;

describe("workersVariantPlugin", () => {
  it("is a pre plugin keyed on resolved absolute paths", async () => {
    const plugin = workersVariantPlugin([kernelPair]);
    expect(plugin.name).toBe("kamski-workers-variants");
    expect(plugin.enforce).toBe("pre");
    const resolveId = plugin.resolveId as unknown as ResolveIdHook;
    const options = { attributes: {}, custom: {}, isEntry: false };
    let seenOptions: unknown;
    const context: FakeResolveContext = {
      resolve: async (source, _importer, resolveOptions) => {
        seenOptions = resolveOptions;
        await Promise.resolve();
        if (source === "./kernel.ts") {
          return { id: "/app/lib/kernel.ts" };
        }
        if (source === "./kernel-query.ts") {
          return { id: "/app/lib/kernel.ts?import" };
        }
        if (source === "./other.ts") {
          return { id: "/app/lib/other.ts" };
        }
        return null;
      },
    };
    await expect(
      resolveId.call(context, "./kernel.ts", "/app/kamski.server.ts", options),
    ).resolves.toBe("/app/lib/kernel.workers.ts");
    await expect(
      resolveId.call(context, "./kernel-query.ts", "/app/kamski.server.ts", options),
    ).resolves.toBe("/app/lib/kernel.workers.ts");
    await expect(
      resolveId.call(context, "./other.ts", "/app/kamski.server.ts", options),
    ).resolves.toBeNull();
    await expect(
      resolveId.call(context, "./missing.ts", "/app/kamski.server.ts", options),
    ).resolves.toBeNull();
    await expect(resolveId.call(context, "./kernel.ts", undefined, options)).resolves.toBeNull();
    expect(seenOptions).toEqual({ ...options, skipSelf: true });
  });

  it("records module ids without their query strings", () => {
    const used = new Set<string>();
    const plugin = moduleRecorderPlugin(used);
    expect(plugin.name).toBe("kamski-module-recorder");
    const transform = plugin.transform as TransformHook;
    expect(transform("code", "/app/lib/kernel.ts")).toBeNull();
    expect(transform("code", "/app/lib/other.ts?import")).toBeNull();
    expect([...used].toSorted()).toEqual(["/app/lib/kernel.ts", "/app/lib/other.ts"]);
  });
});

describe("findNodeSpecifiers", () => {
  it("finds import-shaped node specifiers, deduplicated and sorted", () => {
    const source = [
      'import { hostname } from "node:os";',
      'import "node:fs";',
      'export { join } from "node:path";',
      'const crypto = await import("node:crypto");',
      'const util = require("node:util");',
      'import { hostname as again } from "node:os";',
    ].join("\n");
    expect(findNodeSpecifiers(source)).toEqual([
      "node:crypto",
      "node:fs",
      "node:os",
      "node:path",
      "node:util",
    ]);
  });

  it("allows varied whitespace in import-shaped specifiers", () => {
    const source = [
      'import { hostname } from  "node:os";',
      'const crypto = await import(  "node:crypto");',
      'const util = require  (  "node:util");',
      'import\t"node:fs";',
    ].join("\n");
    expect(findNodeSpecifiers(source)).toEqual(["node:crypto", "node:fs", "node:os", "node:util"]);
  });

  it("ignores plain strings and property names that merely contain node:", () => {
    const source = [
      'const label = "node:os is a builtin";',
      "const wrapped = { node: wrapped };",
      'import { jsx } from "preact/jsx-runtime";',
      'const importx = "node:os";',
      'importx"node:os";',
      'const requirex = requirex("node:util");',
      'const fromage = "node:path";',
    ].join("\n");
    expect(findNodeSpecifiers(source)).toEqual([]);
  });
});

describe("assertWorkersBundleFreeOfNodeBuiltins", () => {
  it("passes a clean bundle and names every specifier in a dirty one", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kamski-bundle-"));
    await writeFile(join(dir, "a.js"), 'import { jsx } from "preact/jsx-runtime";\n');
    await writeFile(join(dir, "b.js"), "export const x = 1;\n");
    await expect(
      assertWorkersBundleFreeOfNodeBuiltins({ bundleDir: dir, files: ["a.js", "b.js"] }),
    ).resolves.toBeUndefined();
    await writeFile(
      join(dir, "b.js"),
      'import "node:os";\nimport { readFileSync } from "node:fs";\n',
    );
    await expect(
      assertWorkersBundleFreeOfNodeBuiltins({ bundleDir: dir, files: ["a.js", "b.js"] }),
    ).rejects.toThrow("imports Node.js builtins (node:fs, node:os)");
  });
});

describe("variant check files", () => {
  it("renders mutual assignability assertions for a pair", () => {
    const source = variantCheckSource(kernelPair);
    expect(source).toContain('import * as baseModule from "/app/lib/kernel.ts";');
    expect(source).toContain('import * as workersModule from "/app/lib/kernel.workers.ts";');
    expect(source).toContain("const baseMatchesWorkers: typeof workersModule = baseModule;");
    expect(source).toContain("const workersMatchesBase: typeof baseModule = workersModule;");
    expect(source).toContain("export { baseMatchesWorkers, workersMatchesBase };");
  });

  it("writes nothing for no pairs, disambiguates name collisions and clears stale files", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-checks-"));
    await writeVariantCheckFiles({ pairs: [], workDir });
    expect(existsSync(join(workDir, "internal", "variant-checks"))).toBe(false);
    const first: WorkersVariantPair = {
      base: "/app/a/b.ts",
      baseRelative: "a/b.ts",
      variant: "/app/a/b.workers.ts",
      variantRelative: "a/b.workers.ts",
    };
    const second: WorkersVariantPair = {
      base: "/app/a-b.ts",
      baseRelative: "a-b.ts",
      variant: "/app/a-b.workers.ts",
      variantRelative: "a-b.workers.ts",
    };
    await writeVariantCheckFiles({ pairs: [first, second], workDir });
    const dir = join(workDir, "internal", "variant-checks");
    expect((await readdir(dir)).toSorted()).toEqual(["a-b-2.ts", "a-b.ts"]);
    await writeFile(join(dir, "stale.ts"), "export {};\n");
    await writeVariantCheckFiles({ pairs: [first], workDir });
    expect((await readdir(dir)).toSorted()).toEqual(["a-b.ts"]);
  });

  it("disambiguates a third collision and collapses separator runs in names", async () => {
    const workDir = await mkdtemp(join(tmpdir(), "kamski-checks-"));
    await writeVariantCheckFiles({
      pairs: [checkPair("a/b.ts"), checkPair("a-b.ts"), checkPair("a--b.ts")],
      workDir,
    });
    expect((await readdir(join(workDir, "internal", "variant-checks"))).toSorted()).toEqual([
      "a-b-2.ts",
      "a-b-3.ts",
      "a-b.ts",
    ]);
    const dotted = await mkdtemp(join(tmpdir(), "kamski-checks-"));
    await writeVariantCheckFiles({ pairs: [checkPair("a.ts/b.ts")], workDir: dotted });
    expect(await readdir(join(dotted, "internal", "variant-checks"))).toEqual(["a-ts-b.ts"]);
  });

  it("notes only the pairs whose base never entered the graph", () => {
    const used: WorkersVariantPair = {
      base: "/app/lib/used.ts",
      baseRelative: "lib/used.ts",
      variant: "/app/lib/used.workers.ts",
      variantRelative: "lib/used.workers.ts",
    };
    expect(unusedVariantNotes([kernelPair, used], new Set(["/app/lib/used.ts"]))).toEqual([
      'workers variant "lib/kernel.workers.ts" is not used: its base module "lib/kernel.ts" is not part of the server module graph',
    ]);
    expect(unusedVariantNotes([used], new Set(["/app/lib/used.ts"]))).toEqual([]);
  });
});
