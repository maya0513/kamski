/**
 * 例アプリの起動点：endpoints/ の宣言からディスパッチ表を生成し、
 * メモリ上の ctx でディスパッチャを組み立て、Node アダプタで
 * listen する。フロントエンド（kamski 本体）との接続はしない。
 */
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildRouteTable } from "../../src/build/discovery.ts";
import { createMemoryCtx } from "../../src/memory-ctx.ts";
import { createDispatcher, type RouteEntry } from "../../src/endpoints/dispatch.ts";
import { listen } from "../../src/server/node.ts";

const here = dirname(fileURLToPath(import.meta.url)),
  outFile = join(here, ".generated", "routes.gen.ts");
await buildRouteTable({ endpointsDir: join(here, "endpoints"), outFile });
const table = (await import(pathToFileURL(outFile).href)) as { routes: RouteEntry[] },
  handler = createDispatcher(table.routes, createMemoryCtx()),
  port = Number(process.env.PORT ?? "8080"),
  server = await listen(handler, { port });
console.log(`kamski backend example listening on http://127.0.0.1:${server.port}`);
