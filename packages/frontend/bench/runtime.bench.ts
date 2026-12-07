import {
  dispatchRequest,
  endpoint,
  parsePath,
  route,
  v,
  type RouteEntry,
} from "@kamski-js/backend";
import { bench, group, run } from "mitata";
import { h } from "preact";
import { DEFAULT_CONFIG } from "../src/config.ts";
import { renderPage } from "../src/render/render.ts";
import { createRouter } from "../src/routing/router.ts";
import {
  createRuntimeHandler,
  type RuntimeApp,
  type RuntimeEntry,
  type StaticResolver,
} from "../src/routing/runtime.ts";

/**
 * 統合ハンドラのベンチ：1リクエストは「バックエンドの表引き →
 * 静的解決 → 動的ページ描画」の順に流れる。その各段と、全部を
 * 落ちる 404 を測る。静的解決はここではメモリ上のスタブ（実 fs の
 * 読みは server の E2E 計測で別に見る）であり、このベンチが見て
 * いるのは核（runtime.ts）の上乗せ分である。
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
const routes: RouteEntry[] = [
  route({
    auth: health.access.kind,
    endpoint: health,
    method: health.method,
    path: health.path,
    segments: parsePath(health.path),
  }),
];
// Ctx は health エンドポイントでは使われないため、空でよい。
const ctx = {};

function PlainPage(): string {
  return "plain";
}

const renderedBenchPage = renderPage(h("main", null, h(PlainPage, null)));
const entry: RuntimeEntry = {
  executeBackend: async (request: Request): Promise<Response | null> => {
    const response = await dispatchRequest(routes, request, { ctx });
    return response;
  },
  middleware: null,
  renderRoute: async (): Promise<{ notfound: true }> => {
    await Promise.resolve();
    return { notfound: true };
  },
  renderRuntimeRoute: async (pattern: string) => {
    await Promise.resolve();
    if (pattern === "/live" || pattern === "/blog/[slug]") {
      return { page: renderedBenchPage, title: "bench", meta: undefined };
    }
    return { skipped: true };
  },
};

const app: RuntimeApp = {
  config: DEFAULT_CONFIG,
  entry,
  hasError: false,
  hasNotfound: false,
  pages: createRouter([
    { pattern: "/live", value: "/live" },
    { pattern: "/blog/[slug]", value: "/blog/[slug]" },
  ]),
};

const cssBody = new TextEncoder().encode("body { color: red; }\n".repeat(50));
const cssResponse = new Response(cssBody, {
  headers: { "content-type": "text/css; charset=utf-8" },
  status: 200,
});
const resolveStatic: StaticResolver = async (pathname: string): Promise<Response | null> => {
  await Promise.resolve();
  return pathname === "/style.css" ? cssResponse.clone() : null;
};

const handler = createRuntimeHandler(app, resolveStatic);

const staticRequest = new Request("http://localhost/style.css");
const backendRequest = new Request("http://localhost/health");
const pageRequest = new Request("http://localhost/live");
const blogRequest = new Request("http://localhost/blog/hello");
const missRequest = new Request("http://localhost/missing");

group("runtime (integrated handler)", () => {
  bench("static hit", async () => {
    await handler(staticRequest);
  });
  bench("backend endpoint hit", async () => {
    await handler(backendRequest);
  });
  bench("dynamic page (load-less render)", async () => {
    await handler(pageRequest);
  });
  bench("backend miss -> page render", async () => {
    await handler(blogRequest);
  });
  bench("404 miss", async () => {
    await handler(missRequest);
  });
});

await run();
