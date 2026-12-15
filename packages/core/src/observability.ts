import type { DispatchHooks, RequestSnapshot, ResponseSnapshot } from "./hooks.ts";
import { isRecord } from "./record.ts";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogRecord {
  readonly level: LogLevel;
  readonly event: string;
  readonly requestId?: string;
  readonly method?: string;
  readonly path?: string;
  readonly status?: number;
  readonly durationMs?: number;
  readonly errorName?: string;
  readonly errorMessage?: string;
}

export interface Logger {
  log(record: LogRecord): void;
}

export type MetricLabels = Readonly<Record<string, string>>;

export interface Metrics {
  increment(name: string, labels?: MetricLabels): void;
  observe(name: string, value: number, labels?: MetricLabels): void;
}

export type SpanAttributes = Readonly<Record<string, string | number | boolean>>;

export interface Span {
  end(attributes?: SpanAttributes): void;
}

export interface Tracer {
  startSpan(name: string, attributes?: SpanAttributes): Span;
}

export type SinkSource<Ctx, Sink extends object> = Sink | ((ctx: Readonly<Ctx>) => Sink);

export interface ObservabilityOptions<Ctx = unknown> {
  logger?: SinkSource<Ctx, Logger> | undefined;
  metrics?: SinkSource<Ctx, Metrics> | undefined;
  tracer?: SinkSource<Ctx, Tracer> | undefined;
}

function resolveSink<Ctx, Sink extends object>(
  source: SinkSource<Ctx, Sink> | undefined,
  ctx: Ctx,
): Sink | undefined {
  if (typeof source === "function") {
    const resolve: (ctx: Readonly<Ctx>) => Sink = source;
    return resolve(ctx);
  }
  return source;
}

function safely(call: () => void): boolean {
  try {
    call();
    return true;
  } catch {
    return false;
  }
}

function pathOf(snapshot: RequestSnapshot): string {
  try {
    return new URL(snapshot.url).pathname;
  } catch {
    return snapshot.url;
  }
}

function assertSink(name: string, source: unknown, methods: readonly string[]): void {
  if (source === undefined || typeof source === "function") {
    return;
  }
  for (const method of methods) {
    if (!isRecord(source) || typeof source[method] !== "function") {
      throw new TypeError(`observability ${name} must implement ${method}()`);
    }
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
    throw new TypeError("defineObservability requires at least one of logger, metrics, or tracer");
  }
  assertSink("logger", options.logger, ["log"]);
  assertSink("metrics", options.metrics, ["increment", "observe"]);
  assertSink("tracer", options.tracer, ["startSpan"]);
  const spans = new WeakMap<RequestSnapshot, Span>();
  const endSpan = (snapshot: RequestSnapshot, attributes: SpanAttributes): void => {
    const span = spans.get(snapshot);
    if (span !== undefined) {
      spans.delete(snapshot);
      safely(() => {
        span.end(attributes);
      });
    }
  };
  return {
    onError: (error, snapshot, ctx): void => {
      const errorName = error instanceof Error ? error.name : "NonError",
        errorMessage = error instanceof Error ? error.message : String(error);
      safely(() => {
        resolveSink(options.logger, ctx)?.log({
          errorMessage,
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
      endSpan(snapshot, { errorName });
    },
    onRequest: (snapshot, ctx): void => {
      safely(() => {
        const tracer = resolveSink(options.tracer, ctx);
        if (tracer !== undefined) {
          spans.set(
            snapshot,
            tracer.startSpan("http.request", {
              method: snapshot.method,
              path: pathOf(snapshot),
              requestId: snapshot.requestId,
            }),
          );
        }
      });
    },
    onResponse: (response: ResponseSnapshot, snapshot, ctx): void => {
      const labels = { method: snapshot.method, status: String(response.status) };
      safely(() => {
        resolveSink(options.logger, ctx)?.log({
          durationMs: response.durationMs,
          event: "http.request.completed",
          level: response.status >= 500 ? "warn" : "info",
          method: snapshot.method,
          path: pathOf(snapshot),
          requestId: snapshot.requestId,
          status: response.status,
        });
      });
      safely(() => {
        const metrics = resolveSink(options.metrics, ctx);
        metrics?.increment("http_requests_total", labels);
        metrics?.observe("http_request_duration_ms", response.durationMs, labels);
      });
      endSpan(snapshot, { durationMs: response.durationMs, status: response.status });
    },
  };
}

export function composeHooks<Ctx>(
  ...hooksList: readonly (DispatchHooks<Ctx> | undefined)[]
): DispatchHooks<Ctx> {
  const present = hooksList.filter((hooks): hooks is DispatchHooks<Ctx> => hooks !== undefined);
  return {
    onError: (error, snapshot, ctx): void => {
      for (const hooks of present) {
        safely(() => {
          hooks.onError?.(error, snapshot, ctx);
        });
      }
    },
    onRequest: (snapshot, ctx): void => {
      for (const hooks of present) {
        safely(() => {
          hooks.onRequest?.(snapshot, ctx);
        });
      }
    },
    onResponse: (response, snapshot, ctx): void => {
      for (const hooks of present) {
        safely(() => {
          hooks.onResponse?.(response, snapshot, ctx);
        });
      }
    },
  };
}

export function createJsonLogger(write: (line: string) => void): Logger {
  return {
    log: (record): void => {
      write(JSON.stringify(record));
    },
  };
}

export interface MemoryLogger extends Logger {
  readonly records: LogRecord[];
  clear(): void;
}

export function createMemoryLogger(): MemoryLogger {
  const records: LogRecord[] = [];
  return {
    clear: (): void => {
      records.length = 0;
    },
    log: (record): void => {
      records.push(Object.freeze({ ...record }));
    },
    records,
  };
}

export interface MetricSample {
  readonly name: string;
  readonly labels: Record<string, string>;
  readonly value: number;
}

export interface MemoryMetrics extends Metrics {
  snapshot(): { counters: MetricSample[]; observations: MetricSample[] };
  clear(): void;
}

function metricKey(name: string, labels: MetricLabels): string {
  return `${name}\n${Object.entries(labels)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n")}`;
}

export function createMemoryMetrics(): MemoryMetrics {
  const counters = new Map<string, MetricSample>(),
    observations: MetricSample[] = [];
  return {
    clear: (): void => {
      counters.clear();
      observations.length = 0;
    },
    increment: (name, labels = {}): void => {
      const key = metricKey(name, labels),
        existing = counters.get(key);
      counters.set(key, {
        labels: { ...labels },
        name,
        value: (existing?.value ?? 0) + 1,
      });
    },
    observe: (name, value, labels = {}): void => {
      observations.push({ labels: { ...labels }, name, value });
    },
    snapshot: () => ({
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
    }),
  };
}

export interface FinishedSpan {
  readonly name: string;
  readonly attributes: Record<string, string | number | boolean>;
}

export interface MemoryTracer extends Tracer {
  readonly spans: FinishedSpan[];
  clear(): void;
}

export function createMemoryTracer(): MemoryTracer {
  const spans: FinishedSpan[] = [];
  return {
    clear: (): void => {
      spans.length = 0;
    },
    spans,
    startSpan: (name, attributes = {}): Span => {
      const collected: Record<string, string | number | boolean> = { ...attributes };
      let ended = false;
      return {
        end: (endAttributes = {}): void => {
          if (ended) {
            return;
          }
          ended = true;
          spans.push({ attributes: { ...collected, ...endAttributes }, name });
        },
      };
    },
  };
}
