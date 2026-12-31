import { describe, expect, it, vi } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { notifyRequest, notifyResponse } from "./hooks.ts";
import {
  createMemoryJobDedupeStore,
  createMemoryJobQueue,
  defineJobs,
  type JobQueue,
  type MemoryJobQueue,
} from "./jobs.ts";
import { createQueueProducer, handleQueueBatch } from "./jobs-cloudflare.ts";
import {
  createMemoryLogger,
  createMemoryMetrics,
  createMemoryTracer,
  defineObservability,
} from "./observability.ts";
import {
  beginJobScope,
  beginRequestScope,
  drainAfterBestEffort,
  flushAfter,
  requestCtx,
  scopedCtx,
} from "./request-scope.ts";

const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const PARENT_SPAN_ID = "00f067aa0ba902b7";

function observedCtx() {
  const logger = createMemoryLogger();
  const metrics = createMemoryMetrics();
  const tracer = createMemoryTracer();
  const hooks = defineObservability({ logger, metrics, tracer });
  const base = { name: "app" };
  return { base, hooks, logger, metrics, tracer };
}

describe("ctx.log and ctx.span", () => {
  it("correlates logs and nests spans under the request span", async () => {
    const { base, hooks, logger, tracer } = observedCtx();
    const request = new Request("http://localhost/items/1", {
      headers: { traceparent: `00-${TRACE_ID}-${PARENT_SPAN_ID}-01` },
    });
    const scope = beginRequestScope(request, { transport: "fetch" });
    scope.route = "/items/[id]";
    const ctx = scopedCtx(base, scope);
    notifyRequest(hooks, { ctx, snapshot: scope.snapshot });
    ctx.log("info", "item.viewed", { itemId: "1", token: "secret-value" });
    const value = await ctx.span("load item", { itemId: "1" }, async (span) => {
      span.log("debug", "item.loading");
      span.setAttributes({ cached: false });
      await span.span("db query", async () => {
        await Promise.resolve();
      });
      return 42;
    });
    expect(value).toBe(42);
    notifyResponse(hooks, { ctx, response: new Response("ok"), snapshot: scope.snapshot });
    const viewed = logger.records.find((record) => record.event === "item.viewed");
    expect(viewed).toMatchObject({
      itemId: "1",
      method: "GET",
      requestId: scope.requestId,
      route: "/items/[id]",
      token: "[redacted]",
      traceId: TRACE_ID,
      transport: "fetch",
    });
    expect(viewed?.spanId).toBe(scope.trace.spanId);
    const loading = logger.records.find((record) => record.event === "item.loading");
    const loadSpan = tracer.spans.find((span) => span.name === "load item");
    const dbSpan = tracer.spans.find((span) => span.name === "db query");
    const requestSpan = tracer.spans.find((span) => span.name === "http.request");
    expect(loading?.spanId).toBe(loadSpan?.spanId);
    expect(loadSpan).toMatchObject({
      parentSpanId: scope.trace.spanId,
      traceId: TRACE_ID,
    });
    expect(loadSpan?.attributes).toMatchObject({ cached: false, route: "/items/[id]" });
    expect(dbSpan?.parentSpanId).toBe(loadSpan?.spanId);
    expect(requestSpan).toMatchObject({ parentSpanId: PARENT_SPAN_ID, traceId: TRACE_ID });
    expect(requestSpan?.attributes.route).toBe("/items/[id]");
  });

  it("starts a new trace for an invalid traceparent and records the fact", () => {
    const { base, hooks, logger, tracer } = observedCtx();
    const request = new Request("http://localhost/items", {
      headers: { traceparent: "not-a-traceparent" },
    });
    const scope = beginRequestScope(request);
    const ctx = scopedCtx(base, scope);
    notifyRequest(hooks, { ctx, snapshot: scope.snapshot });
    notifyResponse(hooks, { ctx, response: new Response("ok"), snapshot: scope.snapshot });
    expect(scope.trace.traceId).not.toBe(TRACE_ID);
    expect(scope.trace.parentSpanId).toBeNull();
    expect(tracer.spans[0]?.attributes.traceparentInvalid).toBe(true);
    expect(logger.records[0]?.traceId).toBe(scope.trace.traceId);
  });

  it("records span failures and rethrows", async () => {
    const { base, hooks, tracer } = observedCtx();
    const request = new Request("http://localhost/items");
    const scope = beginRequestScope(request);
    const ctx = scopedCtx(base, scope);
    notifyRequest(hooks, { ctx, snapshot: scope.snapshot });
    await expect(
      ctx.span("failing", async () => {
        await Promise.resolve();
        throw new TypeError("span boom");
      }),
    ).rejects.toThrow("span boom");
    const span = tracer.spans.find((entry) => entry.name === "failing");
    expect(span?.attributes).toMatchObject({ errorMessage: "span boom", errorName: "TypeError" });
  });

  it("validates log and span declarations", async () => {
    const ctx = requestCtx({}, new Request("http://localhost/items"));
    expect(() => {
      ctx.log("info", "");
    }).toThrow("ctx.log must declare an event name");
    await expect(ctx.span("", async () => 1)).rejects.toThrow("ctx.span must declare a span name");
    await expect(ctx.span("work", undefined as never)).rejects.toThrow(
      "ctx.span must declare a function",
    );
  });

  it("masks nested sensitive fields and correlation overrides", () => {
    const { base, hooks, logger } = observedCtx();
    const request = new Request("http://localhost/items");
    const scope = beginRequestScope(request);
    scope.route = "/items";
    const ctx = scopedCtx(base, scope);
    notifyRequest(hooks, { ctx, snapshot: scope.snapshot });
    ctx.log("warn", "nested", {
      Cookie: "session=abc",
      "set-cookie": "session=abc",
      authorization: "Bearer secret",
      detail: { password: "hunter2", safe: [{ apiKey: "key", ok: true }] },
      route: "/spoofed",
      traceId: "spoofed",
    });
    const record = logger.records.find((entry) => entry.event === "nested");
    expect(record).toMatchObject({
      Cookie: "[redacted]",
      "set-cookie": "[redacted]",
      authorization: "[redacted]",
      detail: { password: "[redacted]", safe: [{ apiKey: "[redacted]", ok: true }] },
      route: "/items",
      traceId: scope.trace.traceId,
    });
  });

  it("rejects ctx fields that shadow the request-scoped contract", () => {
    for (const field of ["afterBestEffort", "fetch", "log", "span"]) {
      const scope = beginJobScope({ jobName: "tick", requestId: "1" });
      expect(() => scopedCtx({ [field]: () => undefined }, scope)).toThrow(
        `ctx already declares ${field}`,
      );
    }
  });

  it("keeps log and span working without declared observability", async () => {
    const ctx = requestCtx({}, new Request("http://localhost/items"));
    ctx.log("info", "unobserved");
    const value = await ctx.span("unobserved span", async (span) => {
      span.log("info", "inside");
      return "done";
    });
    expect(value).toBe("done");
  });
});

describe("ctx.fetch propagation", () => {
  it("propagates traceparent and never incoming baggage", async () => {
    const seen: Headers[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(new Headers(init?.headers));
      return new Response("ok");
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const request = new Request("http://localhost/items", {
        headers: {
          baggage: "userId=secret",
          traceparent: `00-${TRACE_ID}-${PARENT_SPAN_ID}-01`,
        },
      });
      const scope = beginRequestScope(request);
      const ctx = scopedCtx({}, scope);
      await ctx.fetch("https://api.example/items", { headers: { "x-extra": "1" } });
      await ctx.fetch(
        new Request("https://api.example/other", { headers: { baggage: "explicit=1" } }),
      );
      expect(seen[0]?.get("traceparent")).toBe(`00-${TRACE_ID}-${scope.trace.spanId}-01`);
      expect(seen[0]?.get("baggage")).toBeNull();
      expect(seen[0]?.get("x-extra")).toBe("1");
      expect(seen[1]?.get("traceparent")).toBe(`00-${TRACE_ID}-${scope.trace.spanId}-01`);
      expect(seen[1]?.get("baggage")).toBe("explicit=1");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("job trace propagation", () => {
  it("carries the enqueue span into the memory queue job run", async () => {
    const { hooks, logger, tracer } = observedCtx();
    const done: string[] = [];
    const jobs = defineJobs<{ done: string[] }, { greet: { name: string } }>({
      jobs: {
        greet: {
          handler: (ctx, payload) => {
            ctx.log("info", "greet.run", { name: payload.name });
            ctx.done.push(payload.name);
            ctx.afterBestEffort(() => {
              ctx.done.push("after");
            });
          },
          payload: v.object({ name: v.string() }),
        },
      },
    });
    const base = { done };
    const queue: MemoryJobQueue = createMemoryJobQueue({
      ctx: (): typeof withQueue => withQueue,
      jobs,
    });
    const withQueue: { done: string[]; jobQueue: JobQueue<{ greet: { name: string } }> } = {
      ...base,
      jobQueue: queue,
    };
    const request = new Request("http://localhost/items", {
      headers: { traceparent: `00-${TRACE_ID}-${PARENT_SPAN_ID}-01` },
    });
    const scope = beginRequestScope(request);
    scope.route = "/items";
    const ctx = scopedCtx(withQueue, scope);
    notifyRequest(hooks, { ctx, snapshot: scope.snapshot });
    await ctx.jobQueue.enqueue("greet", { name: "maya" });
    notifyResponse(hooks, { ctx, response: new Response("ok"), snapshot: scope.snapshot });
    flushAfter(scope);
    await queue.drain();
    await drainAfterBestEffort(1000);
    expect(done).toEqual(["maya", "after"]);
    const enqueueSpan = tracer.spans.find((span) => span.name === "job.enqueue");
    const runSpan = tracer.spans.find((span) => span.name === "job.run");
    const afterSpan = tracer.spans.find((span) => span.name === "job.after");
    expect(enqueueSpan?.parentSpanId).toBe(scope.trace.spanId);
    expect(runSpan).toMatchObject({ parentSpanId: enqueueSpan?.spanId, traceId: TRACE_ID });
    expect(runSpan?.attributes).toMatchObject({ job: "greet", route: "greet", transport: "job" });
    expect(afterSpan?.parentSpanId).toBe(runSpan?.spanId);
    const greetLog = logger.records.find((record) => record.event === "greet.run");
    expect(greetLog).toMatchObject({ route: "greet", traceId: TRACE_ID, transport: "job" });
    expect(greetLog?.spanId).toBe(runSpan?.spanId);
    expect(logger.records.some((record) => record.event === "job.completed")).toBe(true);
  });

  it("carries traceparent through the Cloudflare envelope", async () => {
    const { hooks, tracer } = observedCtx();
    const jobs = defineJobs<{ done: string[] }, { greet: null }>({
      jobs: {
        greet: {
          handler: (ctx) => {
            ctx.done.push("ran");
          },
          payload: v.null(),
        },
      },
      dedupeStore: createMemoryJobDedupeStore(),
    });
    const sent: unknown[] = [];
    const producer = createQueueProducer(
      {
        send: async (body: unknown) => {
          sent.push(body);
        },
      },
      jobs,
    );
    const base = { done: [] as string[], jobQueue: producer };
    const request = new Request("http://localhost/items", {
      headers: { traceparent: `00-${TRACE_ID}-${PARENT_SPAN_ID}-01` },
    });
    const scope = beginRequestScope(request);
    const ctx = scopedCtx(base, scope);
    notifyRequest(hooks, { ctx, snapshot: scope.snapshot });
    await ctx.jobQueue.enqueue("greet", null);
    const envelope = sent[0] as { traceparent?: string };
    const enqueueSpan = tracer.spans.find((span) => span.name === "job.enqueue");
    expect(envelope.traceparent).toBe(`00-${TRACE_ID}-${enqueueSpan?.spanId}-01`);
    const events: string[] = [];
    await handleQueueBatch({
      batch: {
        messages: [
          {
            ack: () => events.push("ack"),
            attempts: 1,
            body: envelope,
            retry: () => events.push("retry"),
          },
        ],
        queue: "jobs",
      },
      ctx: () => base,
      jobs,
    });
    expect(events).toEqual(["ack"]);
    expect(base.done).toEqual(["ran"]);
    const runSpan = tracer.spans.find((span) => span.name === "job.run");
    expect(runSpan).toMatchObject({ parentSpanId: enqueueSpan?.spanId, traceId: TRACE_ID });
  });

  it("starts a new trace for an invalid job traceparent", async () => {
    const { hooks, tracer } = observedCtx();
    const jobs = defineJobs<{ done: string[] }, { greet: null }>({
      jobs: {
        greet: {
          handler: (ctx) => {
            ctx.done.push("ran");
          },
          payload: v.null(),
        },
      },
    });
    const base = { done: [] as string[] };
    const request = new Request("http://localhost/items");
    const scope = beginRequestScope(request);
    const ctx = scopedCtx(base, scope);
    notifyRequest(hooks, { ctx, snapshot: scope.snapshot });
    await jobs.run(base, "greet", null, { traceparent: "garbage" });
    const runSpan = tracer.spans.find((span) => span.name === "job.run");
    expect(runSpan?.attributes.traceparentInvalid).toBe(true);
    expect(runSpan?.traceId).not.toBe(TRACE_ID);
    expect(runSpan?.parentSpanId).toBeNull();
  });
});

describe("request span binding and ending", () => {
  it("binds sinks once per scope and leaves a valid traceparent unmarked", () => {
    const { base, hooks, logger, tracer } = observedCtx();
    const request = new Request("http://localhost/items", {
      headers: { traceparent: `00-${TRACE_ID}-${PARENT_SPAN_ID}-01` },
    });
    const scope = beginRequestScope(request);
    const ctx = scopedCtx(base, scope);
    notifyRequest(hooks, { ctx, snapshot: scope.snapshot });
    notifyResponse(hooks, { ctx, response: new Response("ok"), snapshot: scope.snapshot });
    ctx.log("info", "item.viewed");
    expect(logger.records.filter((record) => record.event === "item.viewed")).toHaveLength(1);
    const requestSpan = tracer.spans.find((span) => span.name === "http.request");
    expect(requestSpan).toBeDefined();
    expect(Object.hasOwn(requestSpan?.attributes ?? {}, "traceparentInvalid")).toBe(false);
  });

  it("ends the request span with the elapsed duration and no error name", () => {
    const { base, hooks, tracer } = observedCtx();
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    try {
      const scope = beginRequestScope(new Request("http://localhost/items"));
      const ctx = scopedCtx(base, scope);
      notifyRequest(hooks, { ctx, snapshot: scope.snapshot });
      now.mockReturnValue(1250);
      flushAfter(scope);
    } finally {
      now.mockRestore();
    }
    const requestSpan = tracer.spans.find((span) => span.name === "http.request");
    expect(requestSpan?.attributes.durationMs).toBe(250);
    expect(requestSpan?.attributes.status).toBe(200);
    expect(Object.hasOwn(requestSpan?.attributes ?? {}, "errorName")).toBe(false);
  });
});
