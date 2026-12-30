import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import {
  createDispatcher,
  createMemoryLogger,
  createMemoryMetrics,
  createMemoryTracer,
  defineEndpoint,
  defineObservability,
  drainAfterBestEffort,
  routeEntries,
  type RequestCtx,
} from "./index.ts";

interface BaseCtx {
  events: string[];
}

type AppCtx = RequestCtx<BaseCtx>;

const itemEndpoint = defineEndpoint(
  {
    auth: "public",
    input: { params: v.object({ id: v.string() }) },
    method: "GET",
    output: v.object({ id: v.string() }),
    path: "/api/items/[id]",
  },
  async (input, ctx: Readonly<AppCtx>) => {
    ctx.log("info", "item.viewed", { id: input.params.id });
    ctx.afterBestEffort(() => {
      ctx.events.push("after");
    });
    return { id: input.params.id };
  },
);

describe("observability route labels", () => {
  it("labels logs, metrics, and spans with the declared route pattern", async () => {
    const logger = createMemoryLogger();
    const metrics = createMemoryMetrics();
    const tracer = createMemoryTracer();
    const hooks = defineObservability({ logger, metrics, tracer });
    const ctx: BaseCtx = { events: [] };
    const dispatch = createDispatcher(routeEntries([itemEndpoint]), ctx, { hooks });
    const response = await dispatch(
      new Request("http://localhost/api/items/42", {
        headers: { traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01" },
      }),
    );
    expect(response.status).toBe(200);
    await drainAfterBestEffort(1000);
    expect(ctx.events).toEqual(["after"]);
    const viewed = logger.records.find((record) => record.event === "item.viewed");
    expect(viewed).toMatchObject({
      route: "/api/items/[id]",
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      transport: "fetch",
    });
    const completed = logger.records.find((record) => record.event === "http.request.completed");
    expect(completed).toMatchObject({
      method: "GET",
      path: "/api/items/42",
      route: "/api/items/[id]",
      status: 200,
      transport: "fetch",
    });
    expect(metrics.snapshot().counters).toContainEqual({
      labels: { method: "GET", route: "/api/items/[id]", status: "200", transport: "fetch" },
      name: "http_requests_total",
      value: 1,
    });
    const requestSpan = tracer.spans.find((span) => span.name === "http.request");
    const handlerSpan = tracer.spans.find((span) => span.name === "http.handler");
    const afterSpan = tracer.spans.find((span) => span.name === "http.after");
    expect(requestSpan).toMatchObject({
      parentSpanId: "00f067aa0ba902b7",
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
    });
    expect(handlerSpan?.parentSpanId).toBe(requestSpan?.spanId);
    expect(afterSpan?.parentSpanId).toBe(handlerSpan?.spanId);
    expect(viewed?.spanId).toBe(handlerSpan?.spanId);
  });

  it("labels unmatched requests with the fixed unmatched route", async () => {
    const logger = createMemoryLogger();
    const metrics = createMemoryMetrics();
    const hooks = defineObservability({ logger, metrics });
    const dispatch = createDispatcher(routeEntries([itemEndpoint]), { events: [] }, { hooks });
    const response = await dispatch(new Request("http://localhost/nope/123"));
    expect(response.status).toBe(404);
    const completed = logger.records.find((record) => record.event === "http.request.completed");
    expect(completed).toMatchObject({ route: "unmatched", status: 404, transport: "fetch" });
    expect(metrics.snapshot().counters).toContainEqual({
      labels: { method: "GET", route: "unmatched", status: "404", transport: "fetch" },
      name: "http_requests_total",
      value: 1,
    });
  });
});
