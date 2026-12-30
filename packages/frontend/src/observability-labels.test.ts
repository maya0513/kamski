import { describe, expect, it } from "vite-plus/test";
import {
  createMemoryLogger,
  createMemoryMetrics,
  createMemoryTracer,
  defineHealth,
  defineLifecycle,
  defineObservability,
} from "@kamski-js/core";
import { requestCtx } from "@kamski-js/core/internal";
import { resolveConfig } from "./config.ts";
import { createRouter } from "./routing/router.ts";
import { createRuntimeHandler, type RuntimeApp, type RuntimeEntry } from "./routing/runtime.ts";
import { fakeEntry as fakeEntryBase, rendered } from "./runtime.test-helpers.ts";

const config = resolveConfig({ title: "labels test" });

interface BaseCtx {
  events: string[];
}

function makeApp(overrides: Partial<RuntimeEntry> = {}): {
  app: RuntimeApp;
  base: BaseCtx;
  logger: ReturnType<typeof createMemoryLogger>;
  metrics: ReturnType<typeof createMemoryMetrics>;
  tracer: ReturnType<typeof createMemoryTracer>;
} {
  const base: BaseCtx = { events: [] };
  const logger = createMemoryLogger();
  const metrics = createMemoryMetrics();
  const tracer = createMemoryTracer();
  const hooks = defineObservability({ logger, metrics, tracer });
  const entry = fakeEntryBase({
    getCtx: async () => base,
    middleware: async (_request, next) => {
      const response = await next();
      return response;
    },
    renderRuntimeRoute: async (...args) => {
      const [pattern] = args;
      const request = args.at(3) as Request;
      await Promise.resolve();
      const ctx = requestCtx(base, request);
      ctx.log("info", "page.load", { pattern });
      return rendered("title", "body");
    },
    ...overrides,
  });
  const app: RuntimeApp = {
    config,
    entry,
    hasError: false,
    hasNotfound: false,
    hooks,
    pages: createRouter([
      { pattern: "/items/[id]", value: "/items/[id]" },
      { pattern: "/live", value: "/live" },
    ]),
  };
  return { app, base, logger, metrics, tracer };
}

describe("observability route labels in the page runtime", () => {
  it("labels page, middleware, and load spans with the route pattern", async () => {
    const { app, logger, metrics, tracer } = makeApp();
    const handler = createRuntimeHandler(app, async () => null);
    const response = await handler(new Request("http://localhost/items/42"));
    expect(response.status).toBe(200);
    const completed = logger.records.find((record) => record.event === "http.request.completed");
    expect(completed).toMatchObject({
      method: "GET",
      route: "/items/[id]",
      status: 200,
      transport: "page",
    });
    expect(metrics.snapshot().counters).toContainEqual({
      labels: { method: "GET", route: "/items/[id]", status: "200", transport: "page" },
      name: "http_requests_total",
      value: 1,
    });
    const requestSpan = tracer.spans.find((span) => span.name === "http.request");
    const middlewareSpan = tracer.spans.find((span) => span.name === "http.middleware");
    expect(middlewareSpan?.parentSpanId).toBe(requestSpan?.spanId);
    const load = logger.records.find((record) => record.event === "page.load");
    expect(load).toMatchObject({ route: "/items/[id]", transport: "page" });
  });

  it("labels unmatched, static, and health transports", async () => {
    const lifecycle = defineLifecycle();
    const health = defineHealth({ lifecycle });
    const { app, logger } = makeApp({ health });
    const handler = createRuntimeHandler(app, async (pathname) =>
      pathname === "/robots.txt" ? new Response("ok") : null,
    );
    expect((await handler(new Request("http://localhost/missing/1"))).status).toBe(404);
    expect((await handler(new Request("http://localhost/robots.txt"))).status).toBe(200);
    expect((await handler(new Request("http://localhost/healthz"))).status).toBe(200);
    const completed = logger.records.filter((record) => record.event === "http.request.completed");
    expect(completed.map((record) => [record.route, record.transport, record.status])).toEqual([
      ["unmatched", "page", 404],
      ["unmatched", "static", 200],
      ["/healthz", "health", 200],
    ]);
  });
});
