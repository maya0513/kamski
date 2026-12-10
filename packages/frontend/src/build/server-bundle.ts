import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite-plus";
import { frameworkDir } from "./backend-inputs.ts";
import type { ViteBuildOutput } from "./build-outputs.ts";
import { loadVite } from "./lazy-vite.ts";
import {
  assertWorkersBundleFreeOfNodeBuiltins,
  buildWorkersVariantBundle,
  moduleRecorderPlugin,
  type WorkersVariantPair,
} from "./workers-variants.ts";

export function frameworkEntries(here: string = frameworkDir()): {
  index: string;
  client: string;
  internal: string;
} {
  const index = existsSync(join(here, "index.ts"))
      ? join(here, "index.ts")
      : join(here, "index.js"),
    client = existsSync(join(here, "client", "client.ts"))
      ? join(here, "client", "client.ts")
      : join(here, "client", "client.js"),
    internal = existsSync(join(here, "internal.ts"))
      ? join(here, "internal.ts")
      : join(here, "internal.js");
  return { client, index, internal };
}

export async function buildServerBundle(args: {
  alias: { find: string | RegExp; replacement: string }[];
  entry: string;
  outDir: string;
  root: string;
  emptyOutDir?: boolean;
  plugins?: Plugin[];
}): Promise<string[]> {
  const { build: viteBuild } = await loadVite();
  const built = await viteBuild({
    build: { emptyOutDir: args.emptyOutDir ?? true, outDir: args.outDir, ssr: args.entry },
    configFile: false,
    ssr: { external: ["@preact/signals", "@preact/signals-core"] },
    publicDir: false,
    logLevel: "warn",
    oxc: { jsx: { importSource: "preact", runtime: "automatic" } },
    ...(args.plugins === undefined ? {} : { plugins: args.plugins }),
    resolve: { alias: args.alias },
    root: args.root,
  });
  const outputs = [built].flat() as ViteBuildOutput[];
  return outputs.flatMap((output) => output.output.map((item) => item.fileName));
}

export async function buildServerBundles(args: {
  alias: { find: string | RegExp; replacement: string }[];
  frameworkInternal: string;
  root: string;
  serverEntry: string;
  variantPairs: readonly WorkersVariantPair[];
  workDir: string;
}): Promise<{ usedModules: Set<string>; workersBundle: boolean }> {
  const usedModules = new Set<string>(),
    serverDir = join(args.workDir, "server"),
    mainBundleFiles = await buildServerBundle({
      alias: args.alias,
      entry: args.serverEntry,
      outDir: serverDir,
      plugins: [moduleRecorderPlugin(usedModules)],
      root: args.root,
    });
  const workersBundleFiles =
    args.variantPairs.length === 0
      ? null
      : await buildWorkersVariantBundle({
          buildBundle: async (entry, plugins, emptyOutDir) => {
            const files = await buildServerBundle({
              alias: args.alias,
              emptyOutDir,
              entry,
              outDir: serverDir,
              plugins,
              root: args.root,
            });
            return files;
          },
          entry: args.serverEntry,
          frameworkInternal: args.frameworkInternal,
          pairs: args.variantPairs,
          workDir: args.workDir,
        });
  await assertWorkersBundleFreeOfNodeBuiltins({
    bundleDir: serverDir,
    files: workersBundleFiles ?? mainBundleFiles,
  });
  return { usedModules, workersBundle: workersBundleFiles !== null };
}
