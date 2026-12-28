import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { build, type Plugin } from "vite";
import { clientBoundaryPlugin, type ClientBoundaryOptions } from "./client-boundary.ts";
import { frameworkModuleSideEffects, type FrameworkAlias } from "./framework-paths.ts";
import { generatedImportsPlugin } from "./generated-imports.ts";
import { toPosix } from "./shared.ts";
import {
  assertWorkersBundleFreeOfNodeBuiltins,
  buildWorkersVariantBundle,
  moduleRecorderPlugin,
  unusedVariantNotes,
  workersVariantPlugin,
  type WorkersVariantPair,
} from "./workers-variants.ts";

export function pageCachePlugin(root: string): Plugin {
  return {
    enforce: "pre",
    name: "kamski-page-cache",
    resolveId(source: string): string | null {
      return source.split("?")[0] === "#kamski/page-cache"
        ? join(root, ".kamski", "page-cache.ts")
        : null;
    },
  };
}

export function contentRuntimePlugin(contentRuntimeFile: string): Plugin {
  return {
    enforce: "pre",
    name: "kamski-content-runtime",
    resolveId(source: string): string | null {
      const clean = source.split("?")[0] ?? source;
      return clean === "#kamski/content" ? contentRuntimeFile : null;
    },
  };
}

function serverClientPlugin(): Plugin {
  return {
    enforce: "pre",
    load(id: string): string | null {
      if (id !== "\0kamski-server-client") {
        return null;
      }
      return [
        "export const csrfCookieName = null;",
        "export function createClient() {",
        "  return new Proxy({}, { get: (_target, name) => () => { throw new Error(`client ${String(name)} is available in the browser and cannot run during server rendering`); } });",
        "}",
      ].join("\n");
    },
    name: "kamski-server-client",
    resolveId(source: string): string | null {
      return source.split("?")[0] === "#kamski/client" ? "\0kamski-server-client" : null;
    },
  };
}

export interface BundleOptions {
  alias: FrameworkAlias[];
  boundary?: ClientBoundaryOptions | undefined;
  client?: boolean | undefined;
  contentRuntimeFile?: string | undefined;
  css?: boolean | undefined;
  define?: Record<string, string> | undefined;
  entry: string | Record<string, string>;
  external?: string[] | undefined;
  minify?: boolean | undefined;
  outDir: string;
  plugins?: Plugin[] | undefined;
  root: string;
  ssr?: boolean | undefined;
  usedModules?: Set<string> | undefined;
  variants?: readonly WorkersVariantPair[] | undefined;
}

function entryName(entry: string): string {
  return basename(entry).replace(/\.(?:tsx|ts|jsx|js|mts|mjs)$/u, "");
}

export async function bundleWithVite(options: BundleOptions): Promise<string[]> {
  await mkdir(options.outDir, { recursive: true });
  const plugins: Plugin[] = [];
  if (options.variants !== undefined && options.variants.length > 0) {
    plugins.push(workersVariantPlugin(options.variants));
  }
  if (options.contentRuntimeFile !== undefined) {
    plugins.push(contentRuntimePlugin(options.contentRuntimeFile));
  }
  if (options.ssr === true && options.client !== true) {
    plugins.push(serverClientPlugin());
  }
  plugins.push(
    pageCachePlugin(options.root),
    generatedImportsPlugin(options.root, options.client !== true),
  );
  if (options.boundary !== undefined) {
    plugins.push(clientBoundaryPlugin(options.boundary));
  }
  if (options.usedModules !== undefined) {
    plugins.push(moduleRecorderPlugin(options.usedModules));
  }
  plugins.push(...(options.plugins ?? []));
  const input =
    typeof options.entry === "string"
      ? { [entryName(options.entry)]: options.entry }
      : options.entry;
  const result = await build({
    build: {
      assetsInlineLimit: 0,
      cssCodeSplit: false,
      cssMinify: "esbuild",
      emptyOutDir: false,
      minify: options.minify === true ? "esbuild" : false,
      modulePreload: false,
      outDir: options.outDir,
      rolldownOptions: {
        external: options.external ?? [],
        input,
        preserveEntrySignatures: "exports-only",
        output: {
          assetFileNames: "assets/[name][extname]",
          chunkFileNames: "shared-[hash].js",
          entryFileNames: "[name].js",
          format: "es",
          ...(options.ssr === true && typeof options.entry === "string"
            ? { codeSplitting: false }
            : {}),
        },
        treeshake: { moduleSideEffects: frameworkModuleSideEffects(options.alias) },
      },
      sourcemap: false,
      ssr: options.ssr === true,
      target: "es2022",
    },
    configFile: false,
    define: options.define ?? {},
    oxc: { jsx: { importSource: "preact", runtime: "automatic" } },
    logLevel: "warn",
    plugins,
    publicDir: false,
    resolve: { alias: options.alias },
    root: options.root,
  });
  const outputs = Array.isArray(result) ? result : [result];
  const files: string[] = [];
  for (const output of outputs) {
    if ("output" in output) {
      for (const item of output.output) {
        files.push(item.fileName);
      }
    }
  }
  return files.toSorted();
}

export function makeBuildBundle(args: {
  alias: FrameworkAlias[];
  contentRuntimeFile?: string | undefined;
  plugins?: Plugin[] | undefined;
  root: string;
}): (entry: string, outDir: string) => Promise<string[]> {
  return async (entry, outDir) =>
    bundleWithVite({
      alias: args.alias,
      contentRuntimeFile: args.contentRuntimeFile,
      entry,
      outDir,
      plugins: args.plugins,
      root: args.root,
      ssr: true,
    });
}

export async function listBundleFiles(dir: string): Promise<string[]> {
  const files: string[] = [];
  const walk = async (current: string, prefix: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(join(current, entry.name), relative);
      } else if (entry.isFile()) {
        files.push(relative);
      }
    }
  };
  await walk(dir, "");
  return files.toSorted();
}

export async function buildServerBundles(args: {
  alias: FrameworkAlias[];
  contentRuntimeFile: string;
  entryFile: string;
  notes: string[];
  plugins?: Plugin[] | undefined;
  root: string;
  variantPairs: readonly WorkersVariantPair[];
  workDir: string;
}): Promise<{ serverDir: string; workersDir: string }> {
  const serverDir = join(args.workDir, "internal", "server");
  const workersDir = serverDir;
  await rm(serverDir, { force: true, recursive: true });
  const used = new Set<string>();
  await bundleWithVite({
    alias: args.alias,
    contentRuntimeFile: args.contentRuntimeFile,
    entry: args.entryFile,
    external: ["node:*"],
    outDir: serverDir,
    plugins: args.plugins,
    root: args.root,
    ssr: true,
    usedModules: used,
  });
  const buildBundle = async (
    entry: string,
    pairs: readonly WorkersVariantPair[],
    _node: boolean,
  ): Promise<string[]> => {
    const files = await bundleWithVite({
      alias: args.alias,
      contentRuntimeFile: args.contentRuntimeFile,
      entry,
      outDir: workersDir,
      plugins: args.plugins,
      root: args.root,
      ssr: true,
      variants: pairs,
    });
    await assertWorkersBundleFreeOfNodeBuiltins({ bundleDir: workersDir, files });
    return files;
  };
  if (args.variantPairs.length > 0) {
    await buildWorkersVariantBundle({
      buildBundle,
      entry: args.entryFile,
      pairs: args.variantPairs,
      workDir: args.workDir,
    });
  }
  await extractServerCss({
    alias: args.alias,
    contentRuntimeFile: args.contentRuntimeFile,
    entry: args.entryFile,
    outDir: serverDir,
    plugins: args.plugins,
    root: args.root,
  }).catch(() => {});
  args.notes.push(...unusedVariantNotes(args.variantPairs, used));
  return { serverDir, workersDir };
}

export function bundleEntryExists(file: string): boolean {
  return existsSync(file) && extname(file) !== "";
}

export function bundleDirOf(file: string): string {
  return toPosix(dirname(file));
}

export async function extractServerCss(args: {
  alias: FrameworkAlias[];
  contentRuntimeFile?: string | undefined;
  entry: string;
  outDir: string;
  plugins?: Plugin[] | undefined;
  root: string;
}): Promise<void> {
  const cssDir = join(args.outDir, "css-extract");
  const files = await bundleWithVite({
    alias: args.alias,
    client: true,
    contentRuntimeFile: args.contentRuntimeFile,
    entry: args.entry,
    external: ["node:*"],
    minify: true,
    outDir: cssDir,
    plugins: args.plugins,
    root: args.root,
  });
  for (const file of files) {
    if (file.endsWith(".css")) {
      const target = join(args.outDir, "assets", file.split("/").at(-1) ?? file);
      await mkdir(dirname(target), { recursive: true });
      await rename(join(cssDir, file), target).catch(async () => {
        await writeFile(target, await readFile(join(cssDir, file)));
      });
    }
  }
  await rm(cssDir, { force: true, recursive: true });
}
