import { existsSync } from "node:fs";
import { cp, mkdir, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { KamskiConfig } from "../config.ts";
import {
  cloudflareConfigSource,
  cloudflarePackageJsonSource,
  cloudflareWorkerDeclaration,
  workerEntrySource,
  wranglerConfigSource,
  wranglerJsoncSource,
} from "../build/entry-sources.ts";
import { writeFileWithDirs } from "../build/write-file.ts";
import { parseHeadersFile } from "../routing/security-headers.ts";

export function frameworkCloudflarePath(here: string = import.meta.dirname): string {
  if (existsSync(join(here, "cloudflare.ts"))) {
    return join(here, "cloudflare.ts");
  }
  if (existsSync(join(here, "cloudflare.js"))) {
    return join(here, "cloudflare.js");
  }
  if (existsSync(join(here, "index.ts")) || existsSync(join(here, "index.js"))) {
    return existsSync(join(here, "server", "cloudflare.ts"))
      ? join(here, "server", "cloudflare.ts")
      : join(here, "server", "cloudflare.js");
  }
  return join(here, "cloudflare.js");
}

export function workerNameFor(root: string): string {
  const name = basename(root)
    .toLowerCase()
    .replaceAll(/[^a-z0-9-]/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");
  return name === "" ? "kamski-app" : name;
}

const GENERATED_CLOUDFLARE_FILES = new Set([
  "assets",
  "cloudflare.config.ts",
  "package.json",
  "worker.ts",
  "wrangler.config.ts",
  "wrangler.jsonc",
]);

function cloudflareStashDir(workDir: string): string {
  return join(dirname(workDir), ".kamski-cloudflare-stash");
}

export async function stashCloudflareDir(workDir: string): Promise<string | null> {
  const dir = join(workDir, "internal", "cloudflare");
  const stash = cloudflareStashDir(workDir);
  if (!existsSync(dir)) {
    return existsSync(join(stash, "cloudflare")) ? stash : null;
  }
  await rm(stash, { force: true, recursive: true });
  await mkdir(stash, { recursive: true });
  await rename(dir, join(stash, "cloudflare"));
  return stash;
}

export async function restoreCloudflareState(workDir: string, stash: string | null): Promise<void> {
  if (stash === null) {
    return;
  }
  const from = join(stash, "cloudflare");
  if (existsSync(from)) {
    const dir = join(workDir, "internal", "cloudflare");
    await mkdir(dir, { recursive: true });
    const entries = await readdir(from);
    await Promise.all(
      entries
        .filter((entry) => !GENERATED_CLOUDFLARE_FILES.has(entry))
        .map(async (entry) => {
          await cp(join(from, entry), join(dir, entry), {
            recursive: true,
            verbatimSymlinks: true,
          });
        }),
    );
  }
  await rm(stash, { force: true, recursive: true });
}

export async function prepareWorkDir(workDir: string): Promise<string | null> {
  const stash = await stashCloudflareDir(workDir);
  await rm(workDir, { force: true, recursive: true });
  await mkdir(workDir, { recursive: true });
  return stash;
}

export async function writeCloudflareOutput(args: {
  workDir: string;
  root: string;
  config: KamskiConfig;
  pages: string[];
  hasNotfound: boolean;
  hasError: boolean;
  feedPaths?: string[] | undefined;
  stash?: string | null;
  userHeadersSource?: string | null | undefined;
  workersBundle?: boolean;
  assetsSourceDir?: string | undefined;
}): Promise<void> {
  const dir = join(args.workDir, "internal", "cloudflare");
  await mkdir(dir, { recursive: true });
  const name = workerNameFor(args.root),
    workerSource = workerEntrySource({
      config: args.config,
      entryModule:
        args.workersBundle === true
          ? "../server/entry-server.workers.js"
          : "../server/entry-server.js",
      feedPaths: args.feedPaths,
      frameworkCloudflare: frameworkCloudflarePath(),
      hasError: args.hasError,
      hasNotfound: args.hasNotfound,
      pages: args.pages,
      staticHeaderRules:
        args.userHeadersSource === undefined || args.userHeadersSource === null
          ? []
          : parseHeadersFile(args.userHeadersSource),
    }),
    declaration = cloudflareWorkerDeclaration({
      d1Bindings: args.config.cloudflare?.d1Bindings,
      kvBindings: args.config.cloudflare?.kvBindings,
      name,
    }),
    configSource = cloudflareConfigSource(declaration),
    wranglerSource = wranglerConfigSource(declaration),
    wranglerJsonc = wranglerJsoncSource(declaration),
    packageSource = cloudflarePackageJsonSource({ name });
  await Promise.all([
    writeFileWithDirs(join(dir, "worker.ts"), workerSource),
    writeFileWithDirs(join(dir, "cloudflare.config.ts"), configSource),
    writeFileWithDirs(join(dir, "wrangler.config.ts"), wranglerSource),
    writeFileWithDirs(join(dir, "wrangler.jsonc"), wranglerJsonc),
    writeFileWithDirs(join(dir, "package.json"), packageSource),
  ]);
  const assetsDir = join(dir, declaration.assets.directory);
  await rm(assetsDir, { force: true, recursive: true });
  await (args.assetsSourceDir !== undefined && existsSync(args.assetsSourceDir)
    ? cp(args.assetsSourceDir, assetsDir, { dereference: true, recursive: true })
    : mkdir(assetsDir, { recursive: true }));
  await restoreCloudflareState(args.workDir, args.stash ?? null);
}
