/**
 * Kamski CLI。v0.1 が持つのは `build`（SSG）だけ。`dev` は Vite の
 * dev サーバ統合とともに来る。習った相手：Sol の CLI（表面全体が
 * new/dev/build）——表面は小さく保つ。
 */
import { resolve } from "node:path";
import { buildApp } from "./build.ts";

export const USAGE = "usage: kamski build [root]";

export async function main(argv: string[]): Promise<number> {
  const [command, root] = argv;
  if (command === undefined || command === "--help" || command === "-h") {
    console.log(USAGE);
    return 0;
  }
  if (command !== "build") {
    console.error(`unknown command: ${command}\n${USAGE}`);
    return 1;
  }
  const result = await buildApp(resolve(root ?? "."));
  for (const file of result.written) {
    console.log(`built ${file}`);
  }
  for (const endpoint of result.endpoints) {
    console.log(`api ${endpoint.path} (${endpoint.contentType ?? "no content type"})`);
  }
  for (const pattern of result.skipped) {
    console.log(`skipped (prerender = false): ${pattern}`);
  }
  for (const note of result.notes) {
    console.log(note);
  }
  return 0;
}
