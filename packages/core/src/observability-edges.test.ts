import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { bindObservabilityForCtx } from "./define-observability.ts";
import { notifyRequest, notifyResponse } from "./hooks.ts";
import { createMemoryJobDedupeStore, defineJobs } from "./jobs.ts";
import { createQueueProducer, handleQueueBatch } from "./jobs-cloudflare.ts";
import {
  createMemoryLogger,
  createMemoryMetrics,
  createMemoryTracer,
  defineObservability,
} from "./observability.ts";
import {
  baseCtxOf,
  beginJobScope,
  beginRequestScope,
  flushAfter,
  scopedCtx,
  withRequestSpan,
} from "./request-scope.ts";
import { startChildSpan } from "./trace-scope.ts";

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

describe("observability scope edges", () => {
  it("ends the request span on flush when no response hook ran", () => {
    const { base, hooks, tracer } = observedCtx();
    const request = new Request("http://localhost/boom");
    const scope = beginRequestScope(request, { transport: "page" });
    const ctx = scopedCtx(base, scope);
    notifyRequest(hooks, { ctx, snapshot: scope.snapshot });
    flushAfter(scope);
    expect(tracer.spans[0]?.attributes).toMatchObject({ status: 200, transport: "page" });
    const failing = observedCtx();
    const request2 = new Request("http://localhost/boom2");
    const scope2 = beginRequestScope(request2, { transport: "page" });
    const ctx2 = scopedCtx(failing.base, scope2);
    failing.hooks.onError?.(new Error("page boom"), scope2.snapshot, ctx2);
    flushAfter(scope2);
    expect(failing.tracer.spans[0]?.attributes).toMatchObject({
      errorName: "Error",
      status: 500,
    });
  });

  it("keeps the response status for a span end retried on flush", () => {
    const ended: unknown[] = [];
    let attempts = 0;
    const hooks = defineObservability({
      tracer: {
        startSpan: () => ({
          end: (attributes?: unknown) => {
            attempts += 1;
            if (attempts === 1) {
              throw new Error("end down");
            }
            ended.push(attributes);
          },
        }),
      },
    });
    const request = new Request("http://localhost/created");
    const scope = beginRequestScope(request);
    const ctx = scopedCtx({ name: "app" }, scope);
    notifyRequest(hooks, { ctx, snapshot: scope.snapshot });
    notifyResponse(hooks, {
      ctx,
      response: new Response("created", { status: 201 }),
      snapshot: scope.snapshot,
    });
    expect(ended).toEqual([]);
    flushAfter(scope);
    expect(ended).toEqual([
      expect.objectContaining({ route: "unmatched", status: 201, transport: "fetch" }),
    ]);
  });

  it("runs a named span for a request and labels the route", async () => {
    const request = new Request("http://localhost/items/1");
    const value = await withRequestSpan(
      request,
      "http.handler",
      { route: "/items/[id]", transport: "page" },
      async () => 7,
    );
    expect(value).toBe(7);
    const scope = beginRequestScope(request);
    expect(scope.route).toBe("/items/[id]");
    expect(scope.transport).toBe("page");
    await withRequestSpan(new Request("http://localhost/other"), "http.handler", {}, async () => {
      await Promise.resolve();
    });
  });

  it("contains sink failures and masks exotic field values", async () => {
    const hooks = defineObservability({
      logger: {
        log: () => {
          throw new Error("logger down");
        },
      },
      tracer: {
        startSpan: () => {
          throw new Error("tracer down");
        },
      },
    });
    const base = { name: "app" };
    const request = new Request("http://localhost/items");
    const scope = beginRequestScope(request);
    const ctx = scopedCtx(base, scope);
    notifyRequest(hooks, { ctx, snapshot: scope.snapshot });
    const when = new Date(0);
    const bare: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    bare["token"] = "secret";
    ctx.log("info", "exotic", {
      bare,
      deep: { a: { b: { c: { d: { e: { token: "deep" } } } } } },
      when,
    });
    await ctx.span("work", { apiKey: "secret" }, async () => {
      await Promise.resolve();
    });
    notifyResponse(hooks, { ctx, response: new Response("ok"), snapshot: scope.snapshot });
  });
});

describe("observability binding edges", () => {
  it("ends a started span once and forwards other queue fields", async () => {
    const { base, hooks, tracer } = observedCtx();
    const request = new Request("http://localhost/items");
    const scope = beginRequestScope(request);
    const ctx = scopedCtx(base, scope);
    notifyRequest(hooks, { ctx, snapshot: scope.snapshot });
    const started = startChildSpan(scope, "manual");
    started.end();
    started.end(new Error("late"));
    expect(tracer.spans.filter((span) => span.name === "manual")).toHaveLength(1);
    const queue = {
      enqueue: async () => ({ kind: "enqueued" }),
      pending: 3,
      size(): number {
        return this.pending;
      },
    };
    const withQueue = scopedCtx(
      { jobQueue: queue },
      beginJobScope({ jobName: "x", requestId: "1" }),
    );
    expect(withQueue.jobQueue.size()).toBe(3);
    expect(withQueue.jobQueue.pending).toBe(3);
  });

  it("binds observability for a view ctx and ignores non-object ctx", async () => {
    const { base, hooks, logger } = observedCtx();
    const request = new Request("http://localhost/items");
    const scope = beginRequestScope(request);
    const ctx = scopedCtx(base, scope);
    notifyRequest(hooks, { ctx, snapshot: scope.snapshot });
    const jobScope = beginJobScope({ jobName: "tick", requestId: "9" });
    bindObservabilityForCtx(jobScope, ctx);
    bindObservabilityForCtx(jobScope, null);
    bindObservabilityForCtx(jobScope, "ctx");
    const jobCtx = scopedCtx(base, jobScope);
    jobCtx.log("info", "job.tick");
    expect(logger.records.some((record) => record.event === "job.tick")).toBe(true);
  });

  it("rejects a non-string queue traceparent and carries occurrence traceparent", async () => {
    const jobs = defineJobs<{ done: string[] }, { greet: null }>({
      dedupeStore: createMemoryJobDedupeStore(),
      jobs: {
        greet: {
          handler: (ctx) => {
            ctx.done.push("ran");
          },
          payload: v.null(),
        },
      },
      schedules: [{ cron: "0 * * * *", job: "greet", payload: null, timeZone: "UTC" }],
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
    const schedule = jobs.schedules[0] as never;
    await producer.enqueueOccurrence?.({
      idempotencyKey: null,
      job: "greet",
      occurrenceId: "occ-1",
      payload: null,
      schedule,
      scheduledAt: new Date(0),
      traceparent: `00-${TRACE_ID}-${PARENT_SPAN_ID}-01`,
    });
    expect((sent[0] as { traceparent?: string }).traceparent).toBe(
      `00-${TRACE_ID}-${PARENT_SPAN_ID}-01`,
    );
    const events: string[] = [];
    await handleQueueBatch({
      batch: {
        messages: [
          {
            ack: () => events.push("ack"),
            attempts: 1,
            body: { id: "1", name: "greet", payload: null, traceparent: 42 },
            retry: () => events.push("retry"),
          },
        ],
        queue: "jobs",
      },
      ctx: () => ({ done: [] as string[] }),
      deadLetter: {
        send: async () => {
          events.push("dead");
        },
      },
      jobs,
    });
    expect(events).toEqual(["dead", "ack"]);
  });
});

describe("sink shape edges", () => {
  it("spans with a logger-only sink and contains span end failures", async () => {
    const logger = createMemoryLogger();
    const loggerOnly = defineObservability({ logger });
    const request = new Request("http://localhost/items");
    const scope = beginRequestScope(request);
    const ctx = scopedCtx({ name: "app" }, scope);
    notifyRequest(loggerOnly, { ctx, snapshot: scope.snapshot });
    await ctx.span("logger only span", async () => {
      await Promise.resolve();
    });
    const throwing = defineObservability({
      tracer: {
        startSpan: () => ({
          end: () => {
            throw new Error("end down");
          },
        }),
      },
    });
    const request2 = new Request("http://localhost/items2");
    const scope2 = beginRequestScope(request2);
    const ctx2 = scopedCtx({ name: "app" }, scope2);
    notifyRequest(throwing, { ctx: ctx2, snapshot: scope2.snapshot });
    await ctx2.span("throwing end", async () => {
      await Promise.resolve();
    });
    notifyResponse(throwing, {
      ctx: ctx2,
      response: new Response("ok"),
      snapshot: scope2.snapshot,
    });
  });

  it("unwraps view ctx to its base and passes other values through", async () => {
    const base = { name: "app" };
    const scope = beginJobScope({ jobName: "tick", requestId: "1" });
    const view = scopedCtx(base, scope);
    expect(baseCtxOf(view)).toBe(base);
    expect(baseCtxOf(base)).toBe(base);
    expect(baseCtxOf(null)).toBeNull();
    expect(baseCtxOf("ctx")).toBe("ctx");
  });
});
