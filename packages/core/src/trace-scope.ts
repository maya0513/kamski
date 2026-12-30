import { errorMessage } from "./error.ts";
import { isSensitiveFieldKey } from "./hooks.ts";
import { withEnqueueTrace } from "./job-queue.ts";
import type {
  BoundSinks,
  CtxLogFields,
  CtxLogLevel,
  CtxSpan,
  CtxSpanAttributes,
  RequestScope,
} from "./request-scope.ts";
import { formatTraceparent, newSpanId } from "./traceparent.ts";

export function maskFields(fields: CtxLogFields): CtxLogFields {
  const masked: CtxLogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    masked[key] = isSensitiveFieldKey(key) ? "[redacted]" : maskValue(value, 0);
  }
  return masked;
}

function maskValue(value: unknown, depth: number): unknown {
  if (depth > 4 || typeof value !== "object" || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => maskValue(entry, depth + 1));
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return value;
  }
  const masked: CtxLogFields = {};
  for (const [key, entry] of Object.entries(value)) {
    masked[key] = isSensitiveFieldKey(key) ? "[redacted]" : maskValue(entry, depth + 1);
  }
  return masked;
}

export function maskAttributes(attributes: CtxSpanAttributes): CtxSpanAttributes {
  const masked: CtxSpanAttributes = {};
  for (const [key, value] of Object.entries(attributes)) {
    masked[key] = isSensitiveFieldKey(key) ? "[redacted]" : value;
  }
  return masked;
}

function correlation(scope: RequestScope, spanId: string): CtxLogFields {
  return {
    ...(scope.method === "" ? {} : { method: scope.method }),
    requestId: scope.requestId,
    route: scope.route,
    spanId,
    traceId: scope.trace.traceId,
    transport: scope.transport,
  };
}

export function logToScope(
  scope: RequestScope,
  spanId: string,
  level: CtxLogLevel,
  event: string,
  fields: CtxLogFields = {},
): void {
  if (typeof event !== "string" || event === "") {
    throw new TypeError("ctx.log must declare an event name");
  }
  const record = {
    ...maskFields(fields),
    ...correlation(scope, spanId),
    event,
    level,
  };
  for (const sinks of scope.sinks) {
    try {
      sinks.logger?.log(record);
    } catch {
      void 0;
    }
  }
}

export interface StartedSpan {
  handle: CtxSpan;
  spanId: string;
  end(error?: unknown): void;
}

export function startChildSpan(
  scope: RequestScope,
  name: string,
  attributes: CtxSpanAttributes = {},
  parentSpanId: string | null = scope.activeSpanId ?? scope.trace.spanId,
): StartedSpan {
  if (typeof name !== "string" || name === "") {
    throw new TypeError("ctx.span must declare a span name");
  }
  const spanId = newSpanId();
  const startedAt = performance.now();
  const extra: CtxSpanAttributes = {};
  const sinkSpans = scope.sinks.flatMap((sinks) => {
    if (sinks.tracer === undefined) {
      return [];
    }
    try {
      return [
        sinks.tracer.startSpan(
          name,
          maskAttributes({
            ...attributes,
            ...(scope.method === "" ? {} : { method: scope.method }),
            requestId: scope.requestId,
            route: scope.route,
            transport: scope.transport,
          }),
          { parentSpanId, spanId, traceId: scope.trace.traceId },
        ),
      ];
    } catch {
      return [];
    }
  });
  let ended = false;
  const handle: CtxSpan = {
    log: (level, event, fields) => {
      logToScope(scope, spanId, level, event, fields);
    },
    setAttributes: (values) => {
      Object.assign(extra, maskAttributes(values));
    },
    span: async (childName: string, attributesOrRun: unknown, maybeRun?: unknown) =>
      runSpan(scope, childName, attributesOrRun as never, maybeRun as never, spanId),
    spanId,
    traceId: scope.trace.traceId,
  };
  return {
    end(error?: unknown): void {
      if (ended) {
        return;
      }
      ended = true;
      const endAttributes: CtxSpanAttributes = {
        ...extra,
        durationMs: Math.max(0, performance.now() - startedAt),
        ...(error === undefined
          ? {}
          : {
              errorMessage: errorMessage(error),
              errorName: error instanceof Error ? error.name : "NonError",
            }),
      };
      for (const span of sinkSpans) {
        try {
          span.end(endAttributes);
        } catch {
          void 0;
        }
      }
    },
    handle,
    spanId,
  };
}

export async function runSpan<T>(
  scope: RequestScope,
  name: string,
  attributesOrRun: CtxSpanAttributes | ((span: CtxSpan) => Promise<T> | T),
  maybeRun: ((span: CtxSpan) => Promise<T> | T) | undefined,
  parentSpanId?: string | null,
): Promise<T> {
  const run = typeof attributesOrRun === "function" ? attributesOrRun : maybeRun;
  if (typeof run !== "function") {
    throw new TypeError("ctx.span must declare a function to run inside the span");
  }
  const attributes = typeof attributesOrRun === "function" ? {} : attributesOrRun;
  const started =
    parentSpanId === undefined
      ? startChildSpan(scope, name, attributes)
      : startChildSpan(scope, name, attributes, parentSpanId);
  const previous = scope.activeSpanId;
  scope.activeSpanId = started.spanId;
  try {
    const result = await run(started.handle);
    started.end();
    return result;
  } catch (error) {
    started.end(error);
    throw error;
  } finally {
    scope.activeSpanId = previous;
  }
}

export async function withScopeSpan<T>(
  scope: RequestScope,
  name: string,
  attributes: CtxSpanAttributes,
  run: (span: CtxSpan) => Promise<T> | T,
): Promise<T> {
  return runSpan(scope, name, attributes, run);
}

export function scopedFetch(scope: RequestScope): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    if (init?.headers !== undefined) {
      for (const [name, value] of new Headers(init.headers)) {
        headers.set(name, value);
      }
    }
    headers.set(
      "traceparent",
      formatTraceparent(
        scope.trace.traceId,
        scope.activeSpanId ?? scope.trace.spanId,
        scope.trace.sampled,
      ),
    );
    const response = await fetch(input, { ...init, headers });
    return response;
  };
}

interface QueueLike {
  enqueue(name: string, payload: unknown, options?: unknown): Promise<unknown>;
}

export function scopedJobQueue(scope: RequestScope, queue: QueueLike): QueueLike {
  return new Proxy(queue, {
    get: (target, property): unknown => {
      if (property === "enqueue") {
        return async (name: string, payload: unknown, options?: unknown): Promise<unknown> =>
          withScopeSpan(scope, "job.enqueue", { job: name }, async (span) => {
            const result = await target.enqueue(
              name,
              payload,
              withEnqueueTrace(options as never, {
                traceparent: formatTraceparent(
                  scope.trace.traceId,
                  span.spanId,
                  scope.trace.sampled,
                ),
              }),
            );
            return result;
          });
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export function bindSinks(scope: RequestScope, sinks: BoundSinks): void {
  scope.sinks.push(sinks);
}
