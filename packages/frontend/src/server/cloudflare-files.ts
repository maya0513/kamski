import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { KamskiConfig } from "../config.ts";
import { cloudflareConfigSource, cloudflarePackageJsonSource } from "../build/entry-sources.ts";
import { workerEntrySource, wranglerConfigSource } from "../build/server-entry.ts";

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

export async function writeCloudflareOutput(args: {
  workDir: string;
  root: string;
  config: KamskiConfig;
  pages: string[];
  hasNotfound: boolean;
  hasError: boolean;
}): Promise<void> {
  const dir = join(args.workDir, "cloudflare");
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "worker.ts"),
    workerEntrySource({
      config: args.config,
      frameworkCloudflare: frameworkCloudflarePath(),
      hasError: args.hasError,
      hasNotfound: args.hasNotfound,
      pages: args.pages,
    }),
  );
  const name = workerNameFor(args.root);
  await writeFile(join(dir, "cloudflare.config.ts"), cloudflareConfigSource({ name }));
  await writeFile(
    join(dir, "wrangler.config.ts"),
    wranglerConfigSource({ assetsDir: `../../${args.config.outDir}` }),
  );
  await writeFile(join(dir, "package.json"), cloudflarePackageJsonSource({ name }));
}
