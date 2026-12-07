/**
 * Kamski CLI。持つのは `new`（雛形）と `build`（SSG）と `dev`
 * （dev サーバ）と `start`（ランタイム）だけ。
 * 習った相手：Sol の CLI（表面全体が new/dev/build）——表面は
 * 小さく保つ。
 *
 * コマンドごとのモジュールは、選ばれた時点で動的に読み込む。
 * build 系のモジュールは vite-plus（実測で約300ms の読み込み）を
 * 引き連れており、`new` や `--help` のような軽い呼び出しにまで
 * その費用を払わせないためである。vite-plus 自体も、バンドルが
 * 必要になる時点まで読み込まない（lazy-vite.ts を参照）。
 */
import { resolve } from "node:path";
import { scaffoldProject } from "./scaffold.ts";

export const USAGE = "usage: kamski <build|dev|start> [root] | kamski new <name>";

export async function main(argv: string[]): Promise<number> {
  const [command, root] = argv;
  if (command === undefined || command === "--help" || command === "-h") {
    console.log(USAGE);
    return 0;
  }
  if (command === "new") {
    if (root === undefined) {
      console.error(`kamski new requires a project name\n${USAGE}`);
      return 1;
    }
    const files = await scaffoldProject(root, resolve("."));
    for (const file of files) {
      console.log(`created ${root}/${file}`);
    }
    console.log(`done: cd ${root} && pnpm install && pnpm dev`);
    return 0;
  }
  if (command === "dev") {
    const { startDevServer } = await import("../dev/dev.ts");
    const server = await startDevServer(resolve(root ?? "."));
    console.log(`dev server: http://localhost:${server.port}/`);
    return 0;
  }
  if (command === "start") {
    const { startServer } = await import("../server/server.ts");
    const server = await startServer(resolve(root ?? "."));
    console.log(`server: http://localhost:${server.port}/`);
    return 0;
  }
  if (command !== "build") {
    console.error(`unknown command: ${command}\n${USAGE}`);
    return 1;
  }
  const { buildApp } = await import("../build/build.ts");
  const result = await buildApp(resolve(root ?? "."));
  for (const file of result.written) {
    console.log(`built ${file}`);
  }
  for (const endpoint of result.endpoints) {
    console.log(`endpoint ${endpoint.method} ${endpoint.path} (${endpoint.file})`);
  }
  for (const pattern of result.skipped) {
    console.log(`skipped (prerender = false): ${pattern}`);
  }
  for (const note of result.notes) {
    console.log(note);
  }
  return 0;
}
