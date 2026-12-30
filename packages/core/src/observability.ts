import type { AfterErrorInfo, DispatchHooks, RequestSnapshot, ResponseSnapshot } from "./hooks.ts";
import type { ScopeSpanContext } from "./request-scope.ts";

export { bindObservabilityForCtx, defineObservability } from "./define-observability.ts";
export {
  createJsonLogger,
  createMemoryLogger,
  createMemoryMetrics,
  createMemoryTracer,
} from "./memory-sinks.ts";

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
  parentSpanId?: string | null;
  spanId?: string;
  traceId?: string;
}

export type SpanContext = ScopeSpanContext;

export interface Tracer {
  startSpan(name: string, attributes?: SpanAttributes, context?: SpanContext): Span;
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
