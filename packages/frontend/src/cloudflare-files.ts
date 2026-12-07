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

/**
 * Workers 出力の振り分け。エンドポイントや load を使うアプリは
 * Workers 統合が未対応であるため、バックエンド抜きの Worker 出力を
 * 黙って作らず、理由を notes に残して出力自体を省く。
 */
export async function writeCloudflareOrNote(args: {
  features: { endpointCount: number; hasLoad: boolean };
  workDir: string;
  root: string;
  config: KamskiConfig;
  pages: string[];
  hasNotfound: boolean;
  hasError: boolean;
  notes: string[];
}): Promise<void> {
  if (args.features.endpointCount > 0 || args.features.hasLoad) {
    args.notes.push(
      "cloudflare output was skipped: apps using endpoints or load are not supported on Cloudflare Workers yet (Node only)",
    );
    return;
  }
  await writeCloudflareOutput(args);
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
  await writeFile(
    join(dir, "wrangler.jsonc"),
    wranglerConfigSource({
      assetsDir: `../../${args.config.outDir}`,
      name: workerNameFor(args.root),
    }),
  );
}
