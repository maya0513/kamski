import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { Plugin } from "vite-plus";
import type { KamskiConfig } from "../config.ts";
import { serverEntryTypesSource } from "./server-entry.ts";

export interface WorkersVariantPair {
  base: string;
  variant: string;
  baseRelative: string;
  variantRelative: string;
}

const VARIANT_FILE = /\.workers\.(?:ts|tsx)$/u;
const SKIPPED_DIR_NAMES: ReadonlySet<string> = new Set(["dist", "node_modules"]);
const NODE_IMPORT = /(?:\bfrom\s+|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']node:[^"']+["']/gu;

function toPosix(path: string): string {
  return path.split(sep).join("/");
}

function stripQuery(id: string): string {
  const at = id.indexOf("?");
  return at === -1 ? id : id.slice(0, at);
}

async function collectVariantFiles(dir: string, outDirAbs: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIPPED_DIR_NAMES.has(entry.name) || entry.name.startsWith(".") || full === outDirAbs) {
          return [];
        }
        const nestedFiles = await collectVariantFiles(full, outDirAbs);
        return nestedFiles;
      }
      return VARIANT_FILE.test(entry.name) ? [full] : [];
    }),
  );
  return nested.flat();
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
  const collected = await collectVariantFiles(args.root, join(args.root, args.config.outDir)),
    files = collected.toSorted();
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
  const byBase = new Map(pairs.map((pair) => [pair.base, pair.variant]));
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
      return byBase.get(stripQuery(resolved.id)) ?? null;
    },
  };
}

export function moduleRecorderPlugin(used: Set<string>): Plugin {
  return {
    name: "kamski-module-recorder",
    transform(_code, id): null {
      used.add(stripQuery(id));
      return null;
    },
  };
}

export function unusedVariantNotes(
  pairs: readonly WorkersVariantPair[],
  usedModules: ReadonlySet<string>,
): string[] {
  return pairs
    .filter((pair) => !usedModules.has(pair.base))
    .map(
      (pair) =>
        `workers variant "${pair.variantRelative}" is not used: its base module "${pair.baseRelative}" is not part of the server module graph`,
    );
}

export function variantCheckSource(pair: WorkersVariantPair): string {
  return [
    "// kamski build が生成する workers 変種の型表明。手で編集しない。",
    `import * as baseModule from ${JSON.stringify(pair.base)};`,
    `import * as workersModule from ${JSON.stringify(pair.variant)};`,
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
  const dir = join(args.workDir, "variant-checks");
  await rm(dir, { force: true, recursive: true });
  if (args.pairs.length === 0) {
    return;
  }
  await mkdir(dir, { recursive: true });
  const usedNames = new Set<string>(),
    writes = args.pairs.map((pair) => ({
      file: join(dir, checkFileName(pair.baseRelative, usedNames)),
      source: variantCheckSource(pair),
    }));
  await Promise.all(
    writes.map(async (write) => {
      await writeFile(write.file, write.source);
    }),
  );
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
  frameworkInternal: string;
  pairs: readonly WorkersVariantPair[];
  workDir: string;
}): Promise<readonly string[]> {
  const workersEntry = join(args.workDir, "entry-server.workers.tsx");
  await writeFile(workersEntry, await readFile(args.entry, "utf8"));
  const files = await args.buildBundle(workersEntry, [workersVariantPlugin(args.pairs)], false);
  await writeFile(
    join(args.workDir, "server", "entry-server.workers.d.ts"),
    serverEntryTypesSource(args.frameworkInternal),
  );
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
