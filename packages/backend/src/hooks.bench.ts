import { bench, group, run } from "mitata";
import { entryOf } from "./dispatch.test-helpers.ts";
import { createMemoryCtx } from "../../../scripts/test-helpers/memory-ctx.ts";
import { dispatchRequest, type RouteEntry } from "./endpoints/dispatch.ts";
import { defineEndpoint } from "./endpoints/endpoint.ts";
import type { DispatchHooks } from "@kamski-js/core";
import { v } from "@kamski-js/validation";

const health = defineEndpoint(
  {
    auth: "public",
    method: "GET",
    output: v.object({ status: v.literal("ok") }),
    path: "/health",
  },
  (): { status: "ok" } => ({ status: "ok" }),
);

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
if (hookCalls === 0) {
  throw new Error("hooks bench never fired a hook");
}
