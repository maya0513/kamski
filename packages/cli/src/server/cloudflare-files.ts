import { existsSync } from "node:fs";
import { cp, link, mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ResolvedKamskiConfig } from "@kamski-js/frontend/internal";
import { readOgImageFonts, resolveOgImageResvgFiles } from "@kamski-js/frontend/internal/build";
import {
  cloudflareConfigSource,
  cloudflarePackageJsonSource,
  cloudflareWorkerDeclaration,
  cronSchedulesOf,
  jobsQueueDeclarationOf,
  workerEntrySource,
  wranglerConfigSource,
  wranglerJsoncSource,
} from "../build/entry-sources.ts";
import { frameworkDir, frameworkEntries } from "../build/framework-paths.ts";
import { errorMessage, toPosix } from "../build/shared.ts";

export function workerNameFor(root: string): string {
  const name = basename(root)
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "")
    .slice(0, 63)
    .replace(/-+$/u, "");
  return name === "" ? "kamski-app" : name;
}

export function frameworkCloudflarePath(dir: string = frameworkDir()): string {
  const entries = frameworkEntries(dir);
  const normalizedDir = toPosix(dir);
  if (
    normalizedDir.endsWith("frontend") ||
    normalizedDir.endsWith("frontend/src") ||
    normalizedDir.endsWith("frontend/dist")
  ) {
    return entries.cloudflare;
  }
  const ts = join(dir, "server", "cloudflare.ts");
  return existsSync(ts) ? ts : join(dir, "server", "cloudflare.js");
}

export async function linkOrCopyTree(
  source: string,
  target: string,
  linkFile: (from: string, to: string) => Promise<void> = link,
): Promise<void> {
  await mkdir(target, { recursive: true });
  let entries;
  try {
    entries = await readdir(source, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    const info = await stat(from).catch(() => null);
    if (info === null) {
      continue;
    }
    if (info.isDirectory()) {
      await linkOrCopyTree(from, to, linkFile);
    } else {
      await mkdir(dirname(to), { recursive: true });
      try {
        await linkFile(from, to);
      } catch {
        await cp(from, to);
      }
    }
  }
}

function stashDirFor(workDir: string): string {
  return join(dirname(workDir), ".kamski-cloudflare-stash");
}

export async function stashCloudflareDir(workDir: string): Promise<string | null> {
  const dir = join(workDir, "internal", "cloudflare");
  const stash = stashDirFor(workDir);
  if (!existsSync(dir)) {
    return existsSync(stash) ? stash : null;
  }
  await rm(stash, { force: true, recursive: true });
  await mkdir(dirname(stash), { recursive: true });
  await rename(dir, stash);
  return stash;
}

export async function prepareWorkDir(workDir: string): Promise<string | null> {
  await mkdir(workDir, { recursive: true });
  return stashCloudflareDir(workDir);
}

const RESTORED_ENTRIES = [".dev.vars", "node_modules", "package-lock.json"];

export async function restoreCloudflareState(workDir: string, stash: string | null): Promise<void> {
  if (stash === null || !existsSync(stash)) {
    return;
  }
  const dir = join(workDir, "internal", "cloudflare");
  for (const name of RESTORED_ENTRIES) {
    const from = join(stash, name);
    if (existsSync(from)) {
      await mkdir(dir, { recursive: true });
      await rm(join(dir, name), { force: true, recursive: true });
      await rename(from, join(dir, name));
    }
  }
  await rm(stash, { force: true, recursive: true });
}

export interface CloudflareOutputArgs {
  assetsSourceDir?: string | undefined;
  config: ResolvedKamskiConfig;
  entry?:
    | {
        declaredPlatform?: { bindings: { kind: string; name: string }[] } | undefined;
        jobs?: unknown;
      }
    | undefined;
  entryImport?: string | undefined;
  feedPaths?: readonly string[] | undefined;
  hasError: boolean;
  hasNotfound: boolean;
  jobs?: unknown;
  loaderSrc?: string | undefined;
  pages: readonly string[];
  root: string;
  staticHeaderRules?: readonly unknown[] | undefined;
  stash?: string | null | undefined;
  stylesheets?: readonly string[] | undefined;
  workDir: string;
  workersDir?: string | undefined;
}

async function jobsFromWorkersBundle(
  workersDir: string,
): Promise<{ declaredBindings: { kind: string; name: string }[]; jobs: unknown }> {
  const file = join(workersDir, "entry-server.workers.js");
  const fallback = join(workersDir, "entry-server.js");
  const target = existsSync(file) ? file : fallback;
  try {
    const mod = (await import(
      `${pathToFileURL(target).href}?t=${Date.now()}-${Math.random()}`
    )) as {
      declaredPlatform?: { bindings: { kind: string; name: string }[] };
      jobs?: unknown;
    };
    return { declaredBindings: mod.declaredPlatform?.bindings ?? [], jobs: mod.jobs ?? null };
  } catch (error) {
    throw new Error(
      `cannot read the job schedules from the workers server bundle: ${errorMessage(error)}`,
      { cause: error },
    );
  }
}

export async function writeCloudflareOutput(
  args: CloudflareOutputArgs,
): Promise<{ notes: string[] }> {
  const dir = join(args.workDir, "internal", "cloudflare");
  await mkdir(dir, { recursive: true });
  const fromBundle =
    args.workersDir === undefined ? null : await jobsFromWorkersBundle(args.workersDir);
  const jobs = fromBundle === null ? (args.jobs ?? args.entry?.jobs ?? null) : fromBundle.jobs;
  const declaredBindings =
    fromBundle === null
      ? (args.entry?.declaredPlatform?.bindings ?? [])
      : fromBundle.declaredBindings;
  const fonts = await readOgImageFonts(args.root, args.config);
  const worker = workerEntrySource({
    config: args.config,
    entryImport: args.entryImport,
    feedPaths: args.feedPaths,
    frameworkCloudflare: frameworkCloudflarePath(),
    hasError: args.hasError,
    hasNotfound: args.hasNotfound,
    loaderSrc: args.loaderSrc,
    ogImageFontsBase64:
      fonts === undefined ? undefined : fonts.map((font) => Buffer.from(font).toString("base64")),
    pages: args.pages,
    staticHeaderRules: args.staticHeaderRules,
    stylesheets: args.stylesheets,
  });
  await writeFile(join(dir, "worker.ts"), worker);
  if (fonts !== undefined) {
    const { modulePath, wasmPath } = resolveOgImageResvgFiles();
    await cp(modulePath, join(dir, "og-resvg.mjs"));
    await cp(wasmPath, join(dir, "og-resvg.wasm"));
    await writeFile(
      join(dir, "og-resvg.d.mts"),
      "export const Resvg: new (svg: string, options?: unknown) => { render(): { asPng(): Uint8Array } };\nexport function initWasm(input: unknown): Promise<void>;\n",
    );
    await writeFile(
      join(dir, "og-wasm.d.ts"),
      'declare module "*.wasm" {\n  const wasm: WebAssembly.Module;\n  export default wasm;\n}\n',
    );
  }
  const name = workerNameFor(args.root);
  const declaration = cloudflareWorkerDeclaration({
    d1Bindings: args.config.cloudflare?.d1Bindings,
    declaredBindings,
    jobsQueue: jobsQueueDeclarationOf(jobs),
    kvBindings: args.config.cloudflare?.kvBindings,
    name,
    queueBindings: args.config.cloudflare?.queueBindings,
    r2Bindings: args.config.cloudflare?.r2Bindings,
    schedules: cronSchedulesOf(jobs),
  });
  await writeFile(join(dir, "cloudflare.config.ts"), cloudflareConfigSource(declaration));
  await writeFile(join(dir, "wrangler.config.ts"), wranglerConfigSource(declaration));
  await writeFile(join(dir, "wrangler.jsonc"), wranglerJsoncSource(declaration));
  await writeFile(join(dir, "package.json"), cloudflarePackageJsonSource({ name }));
  const assets = join(dir, "assets");
  await rm(assets, { force: true, recursive: true });
  const source = args.assetsSourceDir ?? join(args.root, args.config.outDir);
  await (existsSync(source) ? linkOrCopyTree(source, assets) : mkdir(assets, { recursive: true }));
  if (args.stash !== undefined) {
    await restoreCloudflareState(args.workDir, args.stash);
  }
  return { notes: [] };
}
