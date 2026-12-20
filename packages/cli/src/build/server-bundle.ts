import { join } from "node:path";
import type { InlineConfig, Plugin } from "vite";
import {
  frameworkModuleSideEffects,
  PREACT_DEDUPE,
  type FrameworkAlias,
} from "./framework-paths.ts";
import { serverEntryTypesSource } from "./entry-sources.ts";
import { generatedImportsPlugin } from "./generated-imports.ts";
import { loadVite } from "./lazy-vite.ts";
import { writeFileWithDirs } from "@kamski-js/core/node";
import {
  assertWorkersBundleFreeOfNodeBuiltins,
  buildWorkersVariantBundle,
  moduleRecorderPlugin,
  type WorkersVariantPair,
} from "./workers-variants.ts";

export interface ViteBuildOutput {
  output: { fileName: string }[];
}

export async function writeServerEntryTypes(args: {
  serverDir: string;
  frameworkInternal: string;
  workers: boolean;
}): Promise<void> {
  const source = serverEntryTypesSource(args.frameworkInternal),
    names = args.workers
      ? ["entry-server.d.ts", "entry-server.workers.d.ts"]
      : ["entry-server.d.ts"];
  await Promise.all(
    names.map(async (name) => {
      await writeFileWithDirs(join(args.serverDir, name), source);
    }),
  );
}

export function baseViteOptions(root: string, alias: FrameworkAlias[]): InlineConfig {
  return {
    configFile: false,
    logLevel: "warn",
    oxc: { jsx: { importSource: "preact", runtime: "automatic" } },
    publicDir: false,
    resolve: { alias, dedupe: [...PREACT_DEDUPE] },
    root,
  };
}

export type DiscoveryBundleBuilder = (entry: string, outDir: string) => Promise<void>;

export function createDiscoveryBundleBuilder(args: {
  alias: FrameworkAlias[];
  root: string;
}): DiscoveryBundleBuilder {
  return async (entry, outDir) => {
    await buildServerBundle({ alias: args.alias, entry, outDir, root: args.root });
  };
}

export async function buildServerBundle(args: {
  alias: FrameworkAlias[];
  entry: string;
  outDir: string;
  root: string;
  emptyOutDir?: boolean;
  plugins?: Plugin[];
}): Promise<string[]> {
  const { build: viteBuild } = await loadVite();
  const built = await viteBuild({
    ...baseViteOptions(args.root, args.alias),
    build: {
      cssCodeSplit: false,
      emptyOutDir: args.emptyOutDir ?? true,
      outDir: args.outDir,
      ssrEmitAssets: true,
      rolldownOptions: {
        treeshake: { moduleSideEffects: frameworkModuleSideEffects(args.alias) },
      },
      ssr: args.entry,
    },
    ssr: { external: ["@preact/signals", "@preact/signals-core"] },
    plugins: [generatedImportsPlugin(args.root), ...(args.plugins ?? [])],
  });
  const outputs = [built].flat() as ViteBuildOutput[];
  return outputs.flatMap((output) => output.output.map((item) => item.fileName));
}

export function contentRuntimePlugin(runtimeFile: string): Plugin {
  return {
    enforce: "pre",
    name: "kamski-content-runtime",
    resolveId(source: string): string | null {
      return source.split("?")[0] === "#kamski/content" ? runtimeFile : null;
    },
  };
}

export async function buildServerBundles(args: {
  alias: FrameworkAlias[];
  contentRuntimeFile?: string | undefined;
  frameworkInternal: string;
  loadPlugins(): Promise<Plugin[]>;
  root: string;
  serverEntry: string;
  skipWorkers?: boolean | undefined;
  variantPairs: readonly WorkersVariantPair[];
  workDir: string;
}): Promise<{ cssFiles: string[]; usedModules: Set<string>; workersBundle: boolean }> {
  const usedModules = new Set<string>(),
    serverDir = join(args.workDir, "internal", "server"),
    contentPlugins =
      args.contentRuntimeFile === undefined ? [] : [contentRuntimePlugin(args.contentRuntimeFile)],
    mainBundleFiles = await buildServerBundle({
      alias: args.alias,
      entry: args.serverEntry,
      outDir: serverDir,
      plugins: [
        ...contentPlugins,
        moduleRecorderPlugin(usedModules),
        ...(await args.loadPlugins()),
      ],
      root: args.root,
    });
  const workersBundleFiles =
    args.variantPairs.length === 0 || args.skipWorkers === true
      ? null
      : await buildWorkersVariantBundle({
          buildBundle: async (entry, plugins, emptyOutDir) => {
            const files = await buildServerBundle({
              alias: args.alias,
              emptyOutDir,
              entry,
              outDir: serverDir,
              plugins: [...contentPlugins, ...plugins, ...(await args.loadPlugins())],
              root: args.root,
            });
            return files;
          },
          entry: args.serverEntry,
          pairs: args.variantPairs,
          workDir: args.workDir,
        });
  await writeServerEntryTypes({
    frameworkInternal: args.frameworkInternal,
    serverDir,
    workers: workersBundleFiles !== null,
  });
  await assertWorkersBundleFreeOfNodeBuiltins({
    bundleDir: serverDir,
    files: workersBundleFiles ?? mainBundleFiles,
  });
  const cssFiles = [...mainBundleFiles, ...(workersBundleFiles ?? [])]
    .filter((file) => file.endsWith(".css"))
    .map((file) => join(serverDir, file));
  return { cssFiles, usedModules, workersBundle: workersBundleFiles !== null };
}

export async function buildServerBundlesForPhase(
  prepared: {
    buildOnlyCollections: readonly string[];
    framework: { internal: string };
    serverAlias: FrameworkAlias[];
  },
  args: {
    loadPlugins(): Promise<Plugin[]>;
    root: string;
    runtime: boolean;
    serverEntry: string;
    variantPairs: readonly WorkersVariantPair[];
    workDir: string;
  },
): Promise<{ cssFiles: string[]; usedModules: Set<string>; workersBundle: boolean }> {
  const buildOnly = prepared.buildOnlyCollections.length > 0;
  const result = await buildServerBundles({
    alias: prepared.serverAlias,
    ...(args.runtime
      ? { contentRuntimeFile: join(args.workDir, "internal", "content-runtime.ts") }
      : {}),
    frameworkInternal: prepared.framework.internal,
    loadPlugins: async () => {
      const plugins = await args.loadPlugins();
      return plugins;
    },
    root: args.root,
    serverEntry: args.serverEntry,
    skipWorkers: buildOnly && !args.runtime,
    variantPairs: args.variantPairs,
    workDir: args.workDir,
  });
  return result;
}
