import { errorMessage } from "./error.ts";
import type { AfterErrorInfo, DispatchHooks, RequestSnapshot, ResponseSnapshot } from "./hooks.ts";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogRecord {
  durationMs?: number;
  errorMessage?: string;
  errorName?: string;
  event: string;
  level: LogLevel;
  method?: string;
  path?: string;
  requestId?: string;
  route?: string;
  spanId?: string;
  status?: number;
  traceId?: string;
  transport?: string;
  [key: string]: unknown;
}

export interface Logger {
  log(record: LogRecord): void;
}

export interface MemoryLogger extends Logger {
  readonly records: LogRecord[];
  clear(): void;
}

export type MetricLabels = Record<string, string>;

export interface MetricSample {
  labels: MetricLabels;
  name: string;
  value: number;
}

export interface Metrics {
  increment(name: string, labels?: MetricLabels): void;
  observe(name: string, value: number, labels?: MetricLabels): void;
}

export interface MemoryMetrics extends Metrics {
  clear(): void;
  snapshot(): { counters: MetricSample[]; observations: MetricSample[] };
}

export type SpanAttributes = Record<string, string | number | boolean>;

export interface Span {
  end(attributes?: SpanAttributes): void;
}

export interface FinishedSpan {
  attributes: SpanAttributes;
  name: string;
}

export interface Tracer {
  startSpan(name: string, attributes?: SpanAttributes): Span;
}

export interface MemoryTracer extends Tracer {
  readonly spans: FinishedSpan[];
  clear(): void;
}

export type ObservabilitySink<Ctx, Sink> = Sink | ((ctx: Ctx) => Sink);

export interface ObservabilityOptions<Ctx = unknown> {
  logger?: ObservabilitySink<Ctx, Logger>;
  metrics?: ObservabilitySink<Ctx, Metrics>;
  tracer?: ObservabilitySink<Ctx, Tracer>;
}

export function createMemoryLogger(): MemoryLogger {
  const records: LogRecord[] = [];
  return {
    records,
    clear(): void {
      records.length = 0;
    },
    log(record: LogRecord): void {
      records.push({ ...record });
    },
  };
}

export function createJsonLogger(write: (line: string) => void): Logger {
  return {
    log(record: LogRecord): void {
      write(JSON.stringify(record));
    },
  };
}

function metricKey(name: string, labels: MetricLabels): string {
  return `${name}\0${Object.entries(labels)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\0")}`;
}

export function createMemoryMetrics(): MemoryMetrics {
  const counters = new Map<string, MetricSample>();
  const observations: MetricSample[] = [];
  return {
    clear(): void {
      counters.clear();
      observations.length = 0;
    },
    increment(name: string, labels: MetricLabels = {}): void {
      const key = metricKey(name, labels);
      const existing = counters.get(key);
      if (existing === undefined) {
        counters.set(key, { labels: { ...labels }, name, value: 1 });
      } else {
        existing.value += 1;
      }
    },
    observe(name: string, value: number, labels: MetricLabels = {}): void {
      observations.push({ labels: { ...labels }, name, value });
    },
    snapshot(): { counters: MetricSample[]; observations: MetricSample[] } {
      return {
        counters: [...counters.values()].map((sample) => ({
          labels: { ...sample.labels },
          name: sample.name,
          value: sample.value,
        })),
        observations: observations.map((sample) => ({
          labels: { ...sample.labels },
          name: sample.name,
          value: sample.value,
        })),
      };
    },
  };
}

export function createMemoryTracer(): MemoryTracer {
  const spans: FinishedSpan[] = [];
  return {
    spans,
    clear(): void {
      spans.length = 0;
    },
    startSpan(name: string, attributes: SpanAttributes = {}): Span {
      let ended = false;
      return {
        end(endAttributes: SpanAttributes = {}): void {
          if (ended) {
            return;
          }
          ended = true;
          spans.push({ attributes: { ...attributes, ...endAttributes }, name });
        },
      };
    },
  };
}

function pathOf(snapshot: RequestSnapshot): string {
  try {
    return new URL(snapshot.url).pathname;
  } catch {
    return snapshot.url;
  }
}

function isSinkResolver<Ctx, Sink>(sink: ObservabilitySink<Ctx, Sink>): sink is (ctx: Ctx) => Sink {
  return typeof sink === "function";
}

function resolveSink<Ctx, Sink>(
  sink: ObservabilitySink<Ctx, Sink> | undefined,
  ctx: Ctx,
): Sink | undefined {
  if (sink === undefined) {
    return undefined;
  }
  return isSinkResolver(sink) ? sink(ctx) : sink;
}

function safely(run: () => void): boolean {
  try {
    run();
    return true;
  } catch {
    return false;
  }
}

function contain(result: void | Promise<void>): void {
  const candidate: unknown = result;
  if (candidate instanceof Promise) {
    candidate.catch(() => null);
  }
}

export function defineObservability<Ctx = unknown>(
  options: ObservabilityOptions<Ctx>,
): DispatchHooks<Ctx> {
  if (
    options.logger === undefined &&
    options.metrics === undefined &&
    options.tracer === undefined
  ) {
    throw new Error("observability must declare at least one of logger, metrics, or tracer");
  }
  if (
    options.logger !== undefined &&
    typeof options.logger !== "function" &&
    typeof options.logger.log !== "function"
  ) {
    throw new TypeError("observability logger must implement log()");
  }
  if (options.metrics !== undefined && typeof options.metrics !== "function") {
    if (typeof options.metrics.increment !== "function") {
      throw new TypeError("observability metrics must implement increment()");
    }
    if (typeof options.metrics.observe !== "function") {
      throw new TypeError("observability metrics must implement observe()");
    }
  }
  if (
    options.tracer !== undefined &&
    typeof options.tracer !== "function" &&
    typeof options.tracer.startSpan !== "function"
  ) {
    throw new TypeError("observability tracer must implement startSpan()");
  }
  const states = new WeakMap<RequestSnapshot, { errorName?: string; span?: Span }>();
  return {
    onAfterError(error: unknown, snapshot: RequestSnapshot, ctx: Ctx, info: AfterErrorInfo): void {
      const errorName = error instanceof Error ? error.name : "NonError";
      safely(() => {
        resolveSink(options.logger, ctx)?.log({
          errorMessage: errorMessage(error),
          errorName,
          event: "http.after.failed",
          level: "error",
          method: snapshot.method,
          path: pathOf(snapshot),
          requestId: snapshot.requestId,
          route: info.route,
          spanId: info.spanId,
          traceId: info.traceId,
          transport: info.transport,
        });
      });
      safely(() => {
        resolveSink(options.metrics, ctx)?.increment("http_after_errors_total", {
          method: snapshot.method,
          route: info.route,
          transport: info.transport,
        });
      });
    },
    onError(error: unknown, snapshot: RequestSnapshot, ctx: Ctx): void {
      const errorName = error instanceof Error ? error.name : "NonError";
      const state = states.get(snapshot) ?? {};
      state.errorName = errorName;
      states.set(snapshot, state);
      safely(() => {
        resolveSink(options.logger, ctx)?.log({
          errorMessage: errorMessage(error),
          errorName,
          event: "http.request.failed",
          level: "error",
          method: snapshot.method,
          path: pathOf(snapshot),
          requestId: snapshot.requestId,
        });
      });
      safely(() => {
        resolveSink(options.metrics, ctx)?.increment("http_errors_total", {
          method: snapshot.method,
        });
      });
    },
    onRequest(snapshot: RequestSnapshot, ctx: Ctx): void {
      safely(() => {
        const span = resolveSink(options.tracer, ctx)?.startSpan("http.request", {
          method: snapshot.method,
          path: pathOf(snapshot),
          requestId: snapshot.requestId,
        });
        if (span !== undefined) {
          const state = states.get(snapshot) ?? {};
          state.span = span;
          states.set(snapshot, state);
        }
      });
    },
    onResponse(response: ResponseSnapshot, snapshot: RequestSnapshot, ctx: Ctx): void {
      const path = pathOf(snapshot);
      safely(() => {
        resolveSink(options.logger, ctx)?.log({
          durationMs: response.durationMs,
          event: "http.request.completed",
          level: response.status >= 500 ? "warn" : "info",
          method: snapshot.method,
          path,
          requestId: snapshot.requestId,
          status: response.status,
        });
      });
      safely(() => {
        const metrics = resolveSink(options.metrics, ctx);
        metrics?.increment("http_requests_total", {
          method: snapshot.method,
          status: String(response.status),
        });
        metrics?.observe("http_request_duration_ms", response.durationMs, {
          method: snapshot.method,
          status: String(response.status),
        });
      });
      safely(() => {
        const state = states.get(snapshot);
        const span =
          state?.span ??
          resolveSink(options.tracer, ctx)?.startSpan("http.request", {
            method: snapshot.method,
            path,
            requestId: snapshot.requestId,
          });
        span?.end({
          durationMs: response.durationMs,
          status: response.status,
          ...(state?.errorName === undefined ? {} : { errorName: state.errorName }),
        });
        states.delete(snapshot);
      });
    },
  };
}

export function composeHooks<Ctx = unknown>(
  ...hooks: readonly (DispatchHooks<Ctx> | undefined)[]
): DispatchHooks<Ctx> {
  const present = hooks.filter((hook) => hook !== undefined);
  return {
    onAfterError(error: unknown, snapshot: RequestSnapshot, ctx: Ctx, info: AfterErrorInfo): void {
      for (const hook of present) {
        safely(() => {
          contain(hook.onAfterError?.(error, snapshot, ctx, info));
        });
      }
    },
    onError(error: unknown, snapshot: RequestSnapshot, ctx: Ctx): void {
      for (const hook of present) {
        safely(() => {
          contain(hook.onError?.(error, snapshot, ctx));
        });
      }
    },
    onRequest(snapshot: RequestSnapshot, ctx: Ctx): void {
      for (const hook of present) {
        safely(() => {
          contain(hook.onRequest?.(snapshot, ctx));
        });
      }
    },
    onResponse(response: ResponseSnapshot, snapshot: RequestSnapshot, ctx: Ctx): void {
      for (const hook of present) {
        safely(() => {
          contain(hook.onResponse?.(response, snapshot, ctx));
        });
      }
    },
  };
}
