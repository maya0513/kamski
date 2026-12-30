import { describe, expect, it, vi } from "vite-plus/test";
import {
  applyRequestId,
  notifyError,
  notifyRequest,
  notifyResponse,
  requestSnapshot,
  responseSnapshot,
} from "./hooks.ts";
import {
  composeHooks,
  createJsonLogger,
  createMemoryLogger,
  createMemoryMetrics,
  createMemoryTracer,
  defineObservability,
} from "./observability.ts";

describe("request id correlation", () => {
  it("keeps a valid incoming id and generates one otherwise", () => {
    const kept = requestSnapshot(
      new Request("http://localhost/items", { headers: { "x-request-id": "req-1.2_3" } }),
    );
    expect(kept.requestId).toBe("req-1.2_3");
    expect(kept.headers.get("x-request-id")).toBe("req-1.2_3");
    const generated = requestSnapshot(new Request("http://localhost/items"));
    expect(generated.requestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
    );
    const rejected = requestSnapshot(
      new Request("http://localhost/items", { headers: { "x-request-id": "bad id with spaces" } }),
    );
    expect(rejected.requestId).not.toBe("bad id with spaces");
    const tooLong = requestSnapshot(
      new Request("http://localhost/items", { headers: { "x-request-id": "a".repeat(129) } }),
    );
    expect(tooLong.requestId).toHaveLength(36);
  });

  it("returns one snapshot per request object", () => {
    const request = new Request("http://localhost/items");
    expect(requestSnapshot(request)).toBe(requestSnapshot(request));
    expect(requestSnapshot(new Request("http://localhost/items")).requestId).not.toBe(
      requestSnapshot(request).requestId,
    );
  });

  it("measures response duration from the snapshot", () => {
    const snapshot = requestSnapshot(new Request("http://localhost/items"));
    expect(responseSnapshot(new Response("ok"), snapshot).durationMs).toBeGreaterThanOrEqual(0);
    expect(responseSnapshot(new Response("ok")).durationMs).toBe(0);
    const foreign = { ...snapshot };
    expect(responseSnapshot(new Response("ok"), foreign).durationMs).toBe(0);
  });

  it("applies the request id to a response once", () => {
    const snapshot = requestSnapshot(new Request("http://localhost/items"));
    const response = applyRequestId(new Response("ok"), snapshot);
    expect(response.headers.get("x-request-id")).toBe(snapshot.requestId);
    expect(applyRequestId(response, snapshot)).toBe(response);
    const untouched = new Response("ok");
    expect(applyRequestId(untouched, null)).toBe(untouched);
    const immutable = new Response("ok", { headers: { "x-request-id": "other" } });
    const guarded = new Response("ok", { headers: { "x-request-id": "other" } });
    Object.defineProperty(guarded, "headers", {
      value: new Proxy(guarded.headers, {
        get: (target, property) => {
          if (property === "set") {
            return () => {
              throw new Error("immutable");
            };
          }
          const value: unknown = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      }),
    });
    const replaced = applyRequestId(guarded, snapshot);
    expect(replaced.headers.get("x-request-id")).toBe(snapshot.requestId);
    expect(immutable.headers.get("x-request-id")).toBe("other");
  });
});

describe("defineObservability", () => {
  it("requires at least one sink and validates sink shapes", () => {
    expect(() => defineObservability({})).toThrow("at least one of logger, metrics, or tracer");
    expect(() => defineObservability({ logger: {} as never })).toThrow(
      "observability logger must implement log()",
    );
    expect(() => defineObservability({ metrics: { increment: () => {} } as never })).toThrow(
      "observability metrics must implement observe()",
    );
    expect(() => defineObservability({ tracer: {} as never })).toThrow(
      "observability tracer must implement startSpan()",
    );
    expect(() => defineObservability({ logger: () => createMemoryLogger() })).not.toThrow();
  });

  it("logs, counts, observes, and traces one request", () => {
    const logger = createMemoryLogger(),
      metrics = createMemoryMetrics(),
      tracer = createMemoryTracer(),
      hooks = defineObservability({ logger, metrics, tracer }),
      snapshot = requestSnapshot(
        new Request("http://localhost/items?token=secret", {
          headers: { "x-request-id": "req-9" },
        }),
      );
    notifyRequest(hooks, { ctx: null, snapshot });
    notifyResponse(hooks, { ctx: null, response: new Response("ok"), snapshot });
    expect(logger.records).toHaveLength(1);
    expect(logger.records[0]).toMatchObject({
      event: "http.request.completed",
      level: "info",
      method: "GET",
      path: "/items",
      requestId: "req-9",
      status: 200,
    });
    expect(logger.records[0]?.durationMs).toBeGreaterThanOrEqual(0);
    const snapshotMetrics = metrics.snapshot();
    expect(snapshotMetrics.counters).toEqual([
      {
        labels: { method: "GET", route: "unmatched", status: "200", transport: "fetch" },
        name: "http_requests_total",
        value: 1,
      },
    ]);
    expect(logger.records[0]).toMatchObject({ route: "unmatched", transport: "fetch" });
    expect(snapshotMetrics.observations[0]?.name).toBe("http_request_duration_ms");
    expect(tracer.spans).toEqual([
      {
        attributes: {
          durationMs: expect.any(Number),
          method: "GET",
          path: "/items",
          requestId: "req-9",
          route: "unmatched",
          status: 200,
          transport: "fetch",
        },
        name: "http.request",
      },
    ]);
  });

  it("warns on server errors and records failures", () => {
    const logger = createMemoryLogger(),
      metrics = createMemoryMetrics(),
      tracer = createMemoryTracer(),
      hooks = defineObservability({ logger, metrics, tracer }),
      snapshot = requestSnapshot(new Request("http://localhost/boom"));
    notifyRequest(hooks, { ctx: null, snapshot });
    notifyError(hooks, { ctx: null, error: new TypeError("broken"), snapshot });
    notifyResponse(hooks, {
      ctx: null,
      response: new Response("err", { status: 503 }),
      snapshot,
    });
    expect(logger.records[0]).toMatchObject({
      errorMessage: "broken",
      errorName: "TypeError",
      event: "http.request.failed",
      level: "error",
    });
    expect(logger.records[1]).toMatchObject({ level: "warn", status: 503 });
    expect(metrics.snapshot().counters).toContainEqual({
      labels: { method: "GET", route: "unmatched", transport: "fetch" },
      name: "http_errors_total",
      value: 1,
    });
    expect(tracer.spans).toHaveLength(1);
    expect(tracer.spans[0]?.attributes.errorName).toBe("TypeError");
  });

  it("records non-Error failures and unparsable urls", () => {
    const logger = createMemoryLogger(),
      hooks = defineObservability({ logger }),
      snapshot = requestSnapshot({
        headers: new Headers(),
        method: "GET",
        url: "not a url",
      } as Request);
    notifyError(hooks, { ctx: null, error: "plain failure", snapshot });
    expect(logger.records[0]).toMatchObject({
      errorMessage: "plain failure",
      errorName: "NonError",
      path: "not a url",
    });
  });

  it("resolves sinks from ctx and isolates sink failures", () => {
    const metrics = createMemoryMetrics(),
      tracer = createMemoryTracer(),
      hooks = defineObservability<{ metrics: typeof metrics; tracer: typeof tracer }>({
        logger: () => ({
          log: () => {
            throw new Error("logger down");
          },
        }),
        metrics: (ctx) => ctx.metrics,
        tracer: (ctx) => ctx.tracer,
      }),
      snapshot = requestSnapshot(new Request("http://localhost/items")),
      ctx = { metrics, tracer };
    notifyRequest(hooks, { ctx, snapshot });
    notifyResponse(hooks, { ctx, response: new Response("ok"), snapshot });
    notifyError(hooks, { ctx, error: new Error("late"), snapshot });
    expect(metrics.snapshot().counters).toHaveLength(2);
    expect(tracer.spans).toHaveLength(1);
  });

  it("tolerates missing sinks per signal", () => {
    const logger = createMemoryLogger(),
      hooks = defineObservability({ logger }),
      snapshot = requestSnapshot(new Request("http://localhost/items"));
    notifyRequest(hooks, { ctx: null, snapshot });
    notifyResponse(hooks, { ctx: null, response: new Response("ok"), snapshot });
    expect(logger.records).toHaveLength(1);
    const metrics = createMemoryMetrics(),
      metricsOnly = defineObservability({ metrics });
    notifyRequest(metricsOnly, { ctx: null, snapshot });
    notifyError(metricsOnly, { ctx: null, error: new Error("x"), snapshot });
    expect(metrics.snapshot().counters).toHaveLength(1);
  });
});

describe("composeHooks", () => {
  it("calls every hook and isolates failures", () => {
    const calls: string[] = [],
      hooks = composeHooks(
        undefined,
        {
          onError: () => {
            calls.push("a-error");
          },
          onRequest: () => {
            throw new Error("a down");
          },
          onResponse: () => {
            calls.push("a-response");
          },
        },
        {
          onError: () => {
            calls.push("b-error");
          },
          onRequest: () => {
            calls.push("b-request");
          },
          onResponse: () => {
            calls.push("b-response");
          },
        },
        {},
      ),
      snapshot = requestSnapshot(new Request("http://localhost/items"));
    notifyRequest(hooks, { ctx: null, snapshot });
    notifyResponse(hooks, { ctx: null, response: new Response("ok"), snapshot });
    notifyError(hooks, { ctx: null, error: new Error("x"), snapshot });
    expect(calls).toEqual(["b-request", "a-response", "b-response", "a-error", "b-error"]);
  });
});

describe("memory and json sinks", () => {
  it("writes structured json lines", () => {
    const write = vi.fn(),
      logger = createJsonLogger(write);
    logger.log({ event: "boot", level: "info" });
    expect(write).toHaveBeenCalledWith('{"event":"boot","level":"info"}');
  });

  it("clears memory sinks", () => {
    const logger = createMemoryLogger(),
      metrics = createMemoryMetrics(),
      tracer = createMemoryTracer();
    logger.log({ event: "boot", level: "info" });
    metrics.increment("hits");
    metrics.increment("hits", { route: "/a" });
    metrics.increment("hits", { route: "/a" });
    metrics.observe("size", 3);
    const span = tracer.startSpan("work");
    span.end({ ok: true });
    span.end({ ok: false });
    tracer.startSpan("bare").end();
    expect(metrics.snapshot().counters).toContainEqual({
      labels: { route: "/a" },
      name: "hits",
      value: 2,
    });
    expect(tracer.spans).toEqual([
      { attributes: { ok: true }, name: "work" },
      { attributes: {}, name: "bare" },
    ]);
    logger.clear();
    metrics.clear();
    tracer.clear();
    expect(logger.records).toEqual([]);
    expect(metrics.snapshot()).toEqual({ counters: [], observations: [] });
    expect(tracer.spans).toEqual([]);
  });
});

describe("observability edges", () => {
  it("contains rejected promises from composed async hooks", async () => {
    const declared = {
      onRequest: async (): Promise<void> => {
        throw new Error("async composed hook failed");
      },
    };
    const hooks = composeHooks({ ...declared });
    const snapshot = requestSnapshot(new Request("http://localhost/items"));
    hooks.onRequest?.(snapshot, null);
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 0);
    });
  });

  it("rejects a metrics sink without increment", () => {
    expect(() =>
      defineObservability({
        metrics: { observe: () => {} } as never,
      }),
    ).toThrow("observability metrics must implement increment()");
  });
});

describe("after error observability", () => {
  it("logs and counts after failures with route labels", () => {
    const logger = createMemoryLogger(),
      metrics = createMemoryMetrics(),
      hooks = defineObservability({ logger, metrics }),
      snapshot = requestSnapshot(new Request("http://localhost/items", { method: "POST" }));
    hooks.onAfterError?.(new Error("cleanup failed"), snapshot, null, {
      route: "/items",
      spanId: "00f067aa0ba902b7",
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      transport: "fetch",
    });
    hooks.onAfterError?.("plain", snapshot, null, {
      route: "unmatched",
      spanId: "00f067aa0ba902b7",
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      transport: "page",
    });
    expect(logger.records[0]).toMatchObject({
      errorMessage: "cleanup failed",
      errorName: "Error",
      event: "http.after.failed",
      level: "error",
      method: "POST",
      route: "/items",
      spanId: "00f067aa0ba902b7",
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      transport: "fetch",
    });
    expect(logger.records[1]?.errorName).toBe("NonError");
    expect(metrics.snapshot().counters).toContainEqual({
      labels: { method: "POST", route: "/items", transport: "fetch" },
      name: "http_after_errors_total",
      value: 1,
    });
  });

  it("forwards after errors through composed hooks", () => {
    const seen: string[] = [];
    const declared = {
      onAfterError: async (): Promise<void> => {
        seen.push("b");
        throw new Error("composed after hook failed");
      },
    };
    const hooks = composeHooks(
        {
          onAfterError: () => {
            seen.push("a");
          },
        },
        { ...declared },
      ),
      snapshot = requestSnapshot(new Request("http://localhost/items"));
    hooks.onAfterError?.(new Error("late"), snapshot, null, {
      route: "/items",
      spanId: "00f067aa0ba902b7",
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      transport: "fetch",
    });
    expect(seen).toEqual(["a", "b"]);
  });
});
