import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { Plugin } from "vite";
import type { ResolvedKamskiConfig } from "@kamski-js/frontend/internal";
import { toPosix } from "./shared.ts";

export interface WorkersVariantPair {
  base: string;
  baseRelative: string;
  variant: string;
  variantRelative: string;
}

const VARIANT_PATTERN = /\.workers\.(ts|tsx)$/u;

function skippedDirectory(
  name: string,
  relativePath: string,
  config: ResolvedKamskiConfig,
): boolean {
  const partial = config as { outDir?: string; publicDir?: string };
  return (
    name.startsWith(".") ||
    name === "node_modules" ||
    name === "dist" ||
    name === "coverage" ||
    name === "test" ||
    relativePath === config.outDir ||
    relativePath === config.publicDir ||
    name === partial.outDir?.split("/").at(-1) ||
    name === partial.publicDir?.split("/").at(-1)
  );
}

export async function scanWorkersVariants(args: {
  config: ResolvedKamskiConfig;
  root: string;
}): Promise<WorkersVariantPair[]> {
  const { config, root } = args;
  const variantFiles: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      const relativePath = toPosix(relative(root, path));
      if (entry.isDirectory()) {
        if (!skippedDirectory(entry.name, relativePath, config)) {
          await walk(path);
        }
      } else if (VARIANT_PATTERN.test(entry.name)) {
        variantFiles.push(relativePath);
      }
    }
  };
  await walk(root);
  variantFiles.splice(0, variantFiles.length, ...variantFiles.toSorted());
  const conventionDirs: [string, string][] = [
    ["routes", config.routesDir],
    ["islands", config.islandsDir],
    ["endpoints", config.endpointsDir],
    ["feeds", config.feedsDir],
  ];
  const pairs: WorkersVariantPair[] = [];
  for (const variantRelative of variantFiles) {
    for (const [label, dir] of conventionDirs) {
      if (variantRelative === dir || variantRelative.startsWith(`${dir}/`)) {
        throw new Error(
          `workers variant "${variantRelative}" is inside the ${label} directory ("${dir}"): variants belong with the server modules they replace, outside the convention directories`,
        );
      }
    }
    const baseRelative = variantRelative.replace(/\.workers(\.(?:ts|tsx))$/u, "$1");
    const base = join(root, baseRelative);
    if (!existsSync(base)) {
      throw new Error(
        `workers variant "${variantRelative}" has no base module: add "${baseRelative}" or remove the variant`,
      );
    }
    pairs.push({
      base,
      baseRelative,
      variant: join(root, variantRelative),
      variantRelative,
    });
  }
  pairs.splice(
    0,
    pairs.length,
    ...pairs.toSorted((a, b) => a.baseRelative.localeCompare(b.baseRelative)),
  );
  return pairs;
}

export function workersVariantPlugin(pairs: readonly WorkersVariantPair[]): Plugin {
  const byBase = new Map(pairs.map((pair) => [toPosix(pair.base), pair.variant]));
  return {
    enforce: "pre",
    name: "kamski-workers-variants",
    async resolveId(
      source: string,
      importer: string | undefined,
      options: object,
    ): Promise<string | null> {
      if (importer === undefined) {
        return null;
      }
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (resolved === null) {
        return null;
      }
      const id = toPosix(resolved.id.split("?")[0] ?? resolved.id);
      return byBase.get(id) ?? null;
    },
  };
}

export function moduleRecorderPlugin(used: Set<string>): Plugin {
  return {
    name: "kamski-module-recorder",
    transform(_code: string, id: string): null {
      used.add(id.split("?")[0] ?? id);
      return null;
    },
  };
}

export function findNodeSpecifiers(source: string): string[] {
  const found = new Set<string>();
  const pattern = /\b(?:from|import|require)\s*\(?\s*["'](node:[^"']+)["']/gu;
  for (const match of source.matchAll(pattern)) {
    if (match[1] !== undefined) {
      found.add(match[1]);
    }
  }
  return [...found].toSorted();
}

export async function assertWorkersBundleFreeOfNodeBuiltins(args: {
  bundleDir: string;
  files: readonly string[];
}): Promise<void> {
  const specifiers = new Set<string>();
  for (const file of args.files) {
    const source = await readFile(join(args.bundleDir, file), "utf8");
    for (const specifier of findNodeSpecifiers(source)) {
      specifiers.add(specifier);
    }
  }
  if (specifiers.size > 0) {
    throw new Error(
      `the Cloudflare Workers bundle imports Node.js builtins (${[...specifiers].toSorted().join(", ")}): move the Node-only code behind a .workers.ts variant or remove the import`,
    );
  }
}

export function variantCheckSource(pair: WorkersVariantPair): string {
  return [
    `import * as baseModule from ${JSON.stringify(toPosix(pair.base))};`,
    `import * as workersModule from ${JSON.stringify(toPosix(pair.variant))};`,
    "const baseMatchesWorkers: typeof workersModule = baseModule;",
    "const workersMatchesBase: typeof baseModule = workersModule;",
    "export { baseMatchesWorkers, workersMatchesBase };",
    "",
  ].join("\n");
}

function checkFileName(pair: WorkersVariantPair, taken: Set<string>): string {
  const slug = pair.baseRelative
    .replace(/\.(?:ts|tsx)$/u, "")
    .replaceAll(/[^A-Za-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");
  let name = `${slug}.ts`;
  let counter = 2;
  while (taken.has(name)) {
    name = `${slug}-${counter}.ts`;
    counter += 1;
  }
  taken.add(name);
  return name;
}

export async function writeVariantCheckFiles(args: {
  pairs: readonly WorkersVariantPair[];
  workDir: string;
}): Promise<void> {
  const dir = join(args.workDir, "internal", "variant-checks");
  await rm(dir, { force: true, recursive: true });
  if (args.pairs.length === 0) {
    return;
  }
  await mkdir(dir, { recursive: true });
  const taken = new Set<string>();
  const planned = args.pairs.map((pair) => ({
    name: checkFileName(pair, taken),
    source: variantCheckSource(pair),
  }));
  for (const file of planned) {
    await writeFile(join(dir, file.name), file.source);
  }
}

export async function prepareWorkersVariants(args: {
  config: ResolvedKamskiConfig;
  root: string;
  workDir: string;
}): Promise<WorkersVariantPair[]> {
  const pairs = await scanWorkersVariants({ config: args.config, root: args.root });
  await writeVariantCheckFiles({ pairs, workDir: args.workDir });
  return pairs;
}

export async function buildWorkersVariantBundle(args: {
  buildBundle(
    entry: string,
    pairs: readonly WorkersVariantPair[],
    main: boolean,
  ): Promise<readonly string[]>;
  entry: string;
  pairs: readonly WorkersVariantPair[];
  workDir: string;
}): Promise<readonly string[]> {
  const source = await readFile(args.entry, "utf8");
  const workersEntry = join(args.workDir, "internal", "entry-server.workers.tsx");
  await mkdir(dirname(workersEntry), { recursive: true });
  await writeFile(workersEntry, Buffer.from(source));
  return args.buildBundle(workersEntry, args.pairs, false);
}

export function unusedVariantNotes(
  pairs: readonly WorkersVariantPair[],
  usedModules: ReadonlySet<string>,
): string[] {
  const used = new Set([...usedModules].map((path) => toPosix(path)));
  return pairs
    .filter((pair) => !used.has(toPosix(pair.base)))
    .map(
      (pair) =>
        `workers variant "${pair.variantRelative}" is not used: its base module "${pair.baseRelative}" is not part of the server module graph`,
    );
}
