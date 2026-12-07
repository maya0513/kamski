import { bench, group, run } from "mitata";
import { createMemoryCtx } from "../src/context.ts";
import { dispatchRequest, route, type RouteEntry } from "../src/endpoints/dispatch.ts";
import { endpoint, type Endpoint } from "../src/endpoints/endpoint.ts";
import type { DispatchHooks } from "../src/server/hooks.ts";
import { v } from "../src/validation/validator-composite.ts";

/**
 * 観測フックのベンチ（第2回チューニングで追加）：
 * 「フック未登録時にほぼゼロ」を確認する。未登録（undefined）、
 * 空のオブジェクト、実際に呼ばれるフックあり、の3段で比べる。
 * 空オブジェクトでもスナップショット（Headers の複製）が作られる
 * なら、その費用がここに出る。
 */

const health = endpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ status: v.literal("ok") }),
    path: "/health",
  },
  (): { status: "ok" } => ({ status: "ok" }),
);

function entryOf(e: Endpoint): RouteEntry {
  return route({
    auth: e.access.kind,
    endpoint: e,
    method: e.method,
    path: e.path,
    segments: e.segments,
  });
}
const routes: RouteEntry[] = [entryOf(health)];
const ctx = createMemoryCtx();
const request = new Request("http://localhost/health", {
  headers: { "x-bench": "1", cookie: "a=b" },
});

const emptyHooks: DispatchHooks = {};
let hookCalls = 0;
const fullHooks: DispatchHooks = {
  onRequest: () => {
    hookCalls += 1;
  },
  onResponse: () => {
    hookCalls += 1;
  },
};

group("hooks", () => {
  bench("dispatch GET /health (no hooks)", async () => {
    await dispatchRequest(routes, request, { ctx });
  });
  bench("dispatch GET /health (empty hooks object)", async () => {
    await dispatchRequest(routes, request, { ctx, hooks: emptyHooks });
  });
  bench("dispatch GET /health (hooks with callbacks)", async () => {
    await dispatchRequest(routes, request, { ctx, hooks: fullHooks });
  });
});

await run();
