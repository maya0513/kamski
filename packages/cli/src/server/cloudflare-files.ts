import { existsSync } from "node:fs";
import { cp, link, mkdir, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { errorMessage } from "@kamski-js/core/internal";
import {
  assertServerEntryModule,
  type KamskiConfig,
  parseHeadersFile,
  readOgImageFonts,
  resolveOgImageResvgFiles,
  type ServerEntryModule,
} from "@kamski-js/frontend/internal/build";
import {
  cloudflareConfigSource,
  cloudflarePackageJsonSource,
  cloudflareWorkerDeclaration,
  type JobsQueueDeclaration,
  workerEntrySource,
  wranglerConfigSource,
  wranglerJsoncSource,
} from "../build/entry-sources.ts";
import { ogResvgTypesSource, ogWasmTypesSource } from "../build/og-sources.ts";
import { writeFileWithDirs } from "@kamski-js/core/node";

import { frameworkEntries } from "../build/framework-paths.ts";

export function frameworkCloudflarePath(here: string = import.meta.dirname): string {
  return frameworkEntries(here).cloudflare;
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
  "og-resvg.d.mts",
  "og-resvg.mjs",
  "og-resvg.wasm",
  "og-wasm.d.ts",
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

export async function linkOrCopyTree(
  source: string,
  target: string,
  linkFile: (existingPath: string, newPath: string) => Promise<void> = link,
): Promise<void> {
  await mkdir(target, { recursive: true });
  const entries = await readdir(source, { withFileTypes: true });
  await Promise.all(
    entries.map(async (entry) => {
      const from = join(source, entry.name),
        to = join(target, entry.name);
      if (entry.isDirectory()) {
        await linkOrCopyTree(from, to, linkFile);
      } else if (entry.isFile()) {
        await linkFile(from, to).catch(async () => {
          await cp(from, to);
        });
      } else {
        await cp(from, to, { dereference: true, recursive: true });
      }
    }),
  );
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
  jobsQueue?: JobsQueueDeclaration | null | undefined;
  cronSchedules?: readonly string[] | undefined;
  assetsSourceDir?: string | undefined;
  stylesheets?: readonly string[] | undefined;
}): Promise<void> {
  const dir = join(args.workDir, "internal", "cloudflare");
  await mkdir(dir, { recursive: true });
  const ogFonts = await readOgImageFonts(args.root, args.config);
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
      ...(ogFonts === undefined
        ? {}
        : { ogImageFontsBase64: ogFonts.map((font) => Buffer.from(font).toString("base64")) }),
      staticHeaderRules:
        args.userHeadersSource === undefined || args.userHeadersSource === null
          ? []
          : parseHeadersFile(args.userHeadersSource),
      stylesheets: args.stylesheets,
    }),
    declaration = cloudflareWorkerDeclaration({
      d1Bindings: args.config.cloudflare?.d1Bindings,
      kvBindings: args.config.cloudflare?.kvBindings,
      r2Bindings: args.config.cloudflare?.r2Bindings,
      queueBindings: args.config.cloudflare?.queueBindings,
      jobsQueue: args.jobsQueue,
      schedules: args.cronSchedules,
      name,
    }),
    configSource = cloudflareConfigSource(declaration),
    wranglerSource = wranglerConfigSource(declaration),
    wranglerJsonc = wranglerJsoncSource(declaration),
    packageSource = cloudflarePackageJsonSource({ name });
  const ogFiles = ogFonts === undefined ? null : resolveOgImageResvgFiles();
  await Promise.all([
    writeFileWithDirs(join(dir, "worker.ts"), workerSource),
    ...(ogFiles === null
      ? []
      : [
          cp(ogFiles.modulePath, join(dir, "og-resvg.mjs")),
          cp(ogFiles.wasmPath, join(dir, "og-resvg.wasm")),
          writeFileWithDirs(join(dir, "og-resvg.d.mts"), ogResvgTypesSource()),
          writeFileWithDirs(join(dir, "og-wasm.d.ts"), ogWasmTypesSource()),
        ]),
    writeFileWithDirs(join(dir, "cloudflare.config.ts"), configSource),
    writeFileWithDirs(join(dir, "wrangler.config.ts"), wranglerSource),
    writeFileWithDirs(join(dir, "wrangler.jsonc"), wranglerJsonc),
    writeFileWithDirs(join(dir, "package.json"), packageSource),
  ]);
  const assetsDir = join(dir, declaration.assets.directory);
  await rm(assetsDir, { force: true, recursive: true });
  await (args.assetsSourceDir !== undefined && existsSync(args.assetsSourceDir)
    ? linkOrCopyTree(args.assetsSourceDir, assetsDir)
    : mkdir(assetsDir, { recursive: true }));
  await restoreCloudflareState(args.workDir, args.stash ?? null);
}

export async function cloudflareJobsDeclaration(args: {
  jobs: ServerEntryModule["jobs"];
  workDir: string;
  workersBundle: boolean;
}): Promise<ServerEntryModule["jobs"]> {
  if (!args.workersBundle) {
    return args.jobs;
  }
  try {
    const imported: unknown = await import(
      pathToFileURL(join(args.workDir, "internal", "server", "entry-server.workers.js")).href
    );
    return assertServerEntryModule(imported).jobs;
  } catch (error) {
    throw new Error(
      `kamski build: cannot read the job schedules from the workers server bundle, so the Cloudflare cron triggers cannot be generated from the defineJobs schedules: ${errorMessage(error)}`,
      { cause: error },
    );
  }
}
