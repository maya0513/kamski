import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { Plugin } from "vite";
import type { KamskiConfig } from "@kamski-js/frontend/internal/build";
import { isSkippedScanDirectory, scanFilesSkipping, stripQuery } from "./build-helpers.ts";
import { posixPath, quotedPath } from "./posix-path.ts";
import { writeFileWithDirs } from "@kamski-js/core/node";

export interface WorkersVariantPair {
  base: string;
  variant: string;
  baseRelative: string;
  variantRelative: string;
}

const VARIANT_FILE = /\.workers\.(?:ts|tsx)$/u;
const SKIPPED_DIR_NAMES: ReadonlySet<string> = new Set(["dist", "public"]);
const NODE_IMPORT = /(?:\bfrom\s+|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']node:[^"']+["']/gu;

function toPosix(path: string): string {
  return path.split(sep).join("/");
}

function conventionDirOf(
  variantRelative: string,
  config: KamskiConfig,
): { label: string; dir: string } | null {
  const dirs = [
    { dir: config.routesDir, label: "routes" },
    { dir: config.islandsDir, label: "islands" },
    { dir: config.endpointsDir, label: "endpoints" },
    { dir: config.feedsDir, label: "feeds" },
  ];
  for (const entry of dirs) {
    if (variantRelative.startsWith(`${entry.dir}/`)) {
      return entry;
    }
  }
  return null;
}

export async function scanWorkersVariants(args: {
  root: string;
  config: KamskiConfig;
}): Promise<WorkersVariantPair[]> {
  const scanned = await scanFilesSkipping(args.root, (relDir) => {
      const name = relDir.slice(relDir.lastIndexOf("/") + 1);
      return SKIPPED_DIR_NAMES.has(name) || isSkippedScanDirectory(relDir, args.config);
    }),
    files = scanned
      .filter((file) => VARIANT_FILE.test(file))
      .map((file) => join(args.root, file))
      .toSorted();
  const pairs: WorkersVariantPair[] = [];
  for (const variant of files) {
    const variantRelative = toPosix(relative(args.root, variant)),
      convention = conventionDirOf(variantRelative, args.config);
    if (convention !== null) {
      throw new Error(
        `workers variant "${variantRelative}" is inside the ${convention.label} directory ("${convention.dir}"), where the framework assigns meaning to file names: platform variants are not supported there, so move the module outside that directory`,
      );
    }
    const base = variant.replace(/\.workers\.(?<ext>ts|tsx)$/u, ".$<ext>"),
      baseRelative = toPosix(relative(args.root, base));
    if (!existsSync(base)) {
      throw new Error(
        `workers variant "${variantRelative}" has no base module: a variant replaces the module whose path drops the ".workers" infix ("${baseRelative}"), so create that base module or remove the variant`,
      );
    }
    pairs.push({ base, baseRelative, variant, variantRelative });
  }
  return pairs;
}

export function workersVariantPlugin(pairs: readonly WorkersVariantPair[]): Plugin {
  const byBase = new Map(pairs.map((pair) => [posixPath(pair.base), pair.variant]));
  return {
    enforce: "pre",
    name: "kamski-workers-variants",
    async resolveId(source, importer, options): Promise<string | null> {
      if (importer === undefined) {
        return null;
      }
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (resolved === null) {
        return null;
      }
      return byBase.get(posixPath(stripQuery(resolved.id))) ?? null;
    },
  };
}

export function moduleRecorderPlugin(used: Set<string>): Plugin {
  return {
    name: "kamski-module-recorder",
    transform(_code, id): null {
      used.add(posixPath(stripQuery(id)));
      return null;
    },
  };
}

export function unusedVariantNotes(
  pairs: readonly WorkersVariantPair[],
  usedModules: ReadonlySet<string>,
): string[] {
  return pairs
    .filter((pair) => !usedModules.has(posixPath(pair.base)))
    .map(
      (pair) =>
        `workers variant "${pair.variantRelative}" is not used: its base module "${pair.baseRelative}" is not part of the server module graph`,
    );
}

export function variantCheckSource(pair: WorkersVariantPair): string {
  return [
    "// kamski build が生成する workers 変種の型表明。手で編集しない。",
    `import * as baseModule from ${quotedPath(pair.base)};`,
    `import * as workersModule from ${quotedPath(pair.variant)};`,
    "const baseMatchesWorkers: typeof workersModule = baseModule;",
    "const workersMatchesBase: typeof baseModule = workersModule;",
    "export { baseMatchesWorkers, workersMatchesBase };",
    "",
  ].join("\n");
}

function checkFileName(baseRelative: string, usedNames: Set<string>): string {
  const stem = baseRelative.replace(/\.(?:ts|tsx)$/u, "").replaceAll(/[^a-zA-Z0-9]+/gu, "-");
  let name = stem;
  let counter = 2;
  while (usedNames.has(name)) {
    name = `${stem}-${counter}`;
    counter += 1;
  }
  usedNames.add(name);
  return `${name}.ts`;
}

export async function writeVariantCheckFiles(args: {
  pairs: readonly WorkersVariantPair[];
  workDir: string;
}): Promise<void> {
  const dir = join(args.workDir, "internal", "variant-checks");
  if (args.pairs.length === 0) {
    await rm(dir, { force: true, recursive: true });
    return;
  }
  await mkdir(dir, { recursive: true });
  const usedNames = new Set<string>(),
    writes = args.pairs.map((pair) => ({
      file: join(dir, checkFileName(pair.baseRelative, usedNames)),
      source: variantCheckSource(pair),
    })),
    expected = new Set(writes.map((write) => write.file.slice(dir.length + 1))),
    existing = await readdir(dir);
  await Promise.all([
    ...existing
      .filter((name) => !expected.has(name))
      .map(async (name): Promise<void> => {
        await rm(join(dir, name), { force: true, recursive: true });
      }),
    ...writes.map(async (write) => {
      await writeFileWithDirs(write.file, write.source);
    }),
  ]);
}

export async function prepareWorkersVariants(args: {
  root: string;
  config: KamskiConfig;
  workDir: string;
}): Promise<WorkersVariantPair[]> {
  const pairs = await scanWorkersVariants({ config: args.config, root: args.root });
  await writeVariantCheckFiles({ pairs, workDir: args.workDir });
  return pairs;
}

export async function buildWorkersVariantBundle(args: {
  buildBundle(entry: string, plugins: Plugin[], emptyOutDir: boolean): Promise<readonly string[]>;
  entry: string;
  pairs: readonly WorkersVariantPair[];
  workDir: string;
}): Promise<readonly string[]> {
  const workersEntry = join(args.workDir, "internal", "entry-server.workers.tsx");
  await writeFileWithDirs(workersEntry, await readFile(args.entry, "utf8"));
  const files = await args.buildBundle(workersEntry, [workersVariantPlugin(args.pairs)], false);
  return files;
}

export function findNodeSpecifiers(source: string): string[] {
  const found = new Set<string>();
  for (const match of source.matchAll(NODE_IMPORT)) {
    const [text] = match;
    found.add(text.slice(text.indexOf("node:"), -1));
  }
  return [...found].toSorted();
}

export async function assertWorkersBundleFreeOfNodeBuiltins(args: {
  bundleDir: string;
  files: readonly string[];
}): Promise<void> {
  const found = new Set<string>();
  await Promise.all(
    args.files.map(async (file) => {
      const source = await readFile(join(args.bundleDir, file), "utf8");
      for (const specifier of findNodeSpecifiers(source)) {
        found.add(specifier);
      }
    }),
  );
  if (found.size > 0) {
    throw new Error(
      `the Cloudflare Workers bundle imports Node.js builtins (${[...found].toSorted().join(", ")}), which do not exist on Workers: give the importing module a *.workers.ts(x) variant that avoids them, or remove the import`,
    );
  }
}
