import { bench, group, run } from "mitata";
import { h } from "preact";
import { createWorker, type WorkerApp } from "../src/server/cloudflare.ts";
import { resolveConfig } from "../src/config.ts";
import { renderPage } from "../src/render/render.ts";
import type { RuntimeEntry } from "../src/routing/runtime.ts";

function PlainPage(): string {
  return "plain";
}
const renderedBenchPage = renderPage(h("main", null, h(PlainPage, null)));

const entry: RuntimeEntry = {
  executeBackend: async (): Promise<Response | null> => {
    await Promise.resolve();
    return null;
  },
  middleware: null,
  renderRoute: async (): Promise<{ notfound: true }> => {
    await Promise.resolve();
    return { notfound: true };
  },
  renderRuntimeRoute: async (pattern: string) => {
    await Promise.resolve();
    if (pattern === "/live") {
      return { page: renderedBenchPage, title: "bench", meta: undefined };
    }
    return { skipped: true };
  },
};

const app: WorkerApp = {
  config: resolveConfig(),
  entry,
  hasError: false,
  hasNotfound: false,
  pages: ["/live"],
};
const worker = createWorker(app);

const assets = {
  fetch: async (request: Request): Promise<Response> => {
    await Promise.resolve();
    const url = new URL(request.url);
    if (url.pathname === "/style.css") {
      return new Response("body { color: red; }", { status: 200 });
    }
    return new Response("not found", { status: 404 });
  },
};
const env = { ASSETS: assets };

const pageRequest = new Request("http://localhost/live");
const staticRequest = new Request("http://localhost/style.css");
const missRequest = new Request("http://localhost/missing");

await worker.fetch(pageRequest, env);
await worker.fetch(missRequest, env);

group("cloudflare worker fetch", () => {
  bench("dynamic page (assets negative cache steady)", async () => {
    await worker.fetch(pageRequest, env);
  });
  bench("static hit (ASSETS stub)", async () => {
    await worker.fetch(staticRequest, env);
  });
  bench("404 miss (assets negative cache steady)", async () => {
    await worker.fetch(missRequest, env);
  });
});

await run();
