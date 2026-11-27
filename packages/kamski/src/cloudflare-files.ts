/**
 * ビルド時の Cloudflare 出力：.kamski/cloudflare/ へ Worker エントリと
 * wrangler 設定を生成する。実行時のアダプタ（cloudflare.ts）とは分け、
 * Node の API はこちら側にだけ置く（アダプタの実行経路には持ち込まない）。
 */
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { KamskiConfig } from "./config.ts";
import { workerEntrySource, wranglerConfigSource } from "./entries.ts";

export function frameworkCloudflarePath(here: string = import.meta.dirname): string {
  return existsSync(join(here, "cloudflare.ts"))
    ? join(here, "cloudflare.ts")
    : join(here, "cloudflare.js");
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
  apis: string[];
  hasNotfound: boolean;
}): Promise<void> {
  const dir = join(args.workDir, "cloudflare");
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "worker.ts"),
    workerEntrySource({
      apis: args.apis,
      config: args.config,
      frameworkCloudflare: frameworkCloudflarePath(),
      hasNotfound: args.hasNotfound,
      pages: args.pages,
    }),
  );
  await writeFile(
    join(dir, "wrangler.jsonc"),
    wranglerConfigSource({
      assetsDir: `../../${args.config.outDir}`,
      name: workerNameFor(args.root),
    }),
  );
}
