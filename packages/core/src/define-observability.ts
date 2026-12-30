import { errorMessage } from "./error.ts";
import type { AfterErrorInfo, DispatchHooks, RequestSnapshot, ResponseSnapshot } from "./hooks.ts";
import type { ObservabilityOptions, ObservabilitySink, Span } from "./observability.ts";
import {
  baseCtxOf,
  scopeOfSnapshot,
  type BoundSinks,
  type CtxSpanAttributes,
  type RequestScope,
} from "./request-scope.ts";
import { bindSinks } from "./trace-scope.ts";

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

const observabilityByCtx = new WeakMap<object, ObservabilityOptions<never>[]>();

export function bindObservabilityForCtx(scope: RequestScope, ctx: unknown): void {
  if (typeof ctx !== "object" || ctx === null) {
    return;
  }
  const base = baseCtxOf(ctx) as object;
  const known = observabilityByCtx.get(base) ?? [];
  for (const options of new Set(known)) {
    bindSinks(scope, resolveSinks(options as ObservabilityOptions, ctx));
  }
}

function resolveSinks<Ctx>(options: ObservabilityOptions<Ctx>, ctx: Ctx): BoundSinks {
  return {
    logger: resolveSink(options.logger, ctx),
    metrics: resolveSink(options.metrics, ctx),
    tracer: resolveSink(options.tracer, ctx),
  };
}

function labelsOf(scope: RequestScope | undefined): { route: string; transport: string } {
  return {
    route: scope?.route ?? "unmatched",
    transport: scope?.transport ?? "fetch",
  };
}

function correlationOf(scope: RequestScope | undefined): Record<string, string> {
  if (scope === undefined) {
    return { route: "unmatched", transport: "fetch" };
  }
  return {
    route: scope.route,
    spanId: scope.trace.spanId,
    traceId: scope.trace.traceId,
    transport: scope.transport,
  };
}

function assertObservabilityOptions<Ctx>(options: ObservabilityOptions<Ctx>): void {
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
}

interface ObservabilityState<Ctx> {
  bindScope(scope: RequestScope | undefined, ctx: Ctx): BoundSinks;
  endRequestSpan(
    scope: RequestScope | undefined,
    snapshot: RequestSnapshot,
    response: { durationMs: number; status: number },
  ): void;
  ensureRequestSpan(
    scope: RequestScope | undefined,
    snapshot: RequestSnapshot,
    sinks: BoundSinks,
  ): void;
  states: WeakMap<RequestSnapshot, { errorName?: string; span?: Span }>;
}

function createObservabilityState<Ctx>(
  options: ObservabilityOptions<Ctx>,
): ObservabilityState<Ctx> {
  const states = new WeakMap<RequestSnapshot, { errorName?: string; span?: Span }>();
  const boundScopes = new WeakSet<RequestScope>();
  const rememberCtx = (scope: RequestScope | undefined, ctx: Ctx): void => {
    if (typeof ctx !== "object" || ctx === null) {
      return;
    }
    const base = baseCtxOf(ctx) as object;
    const known = observabilityByCtx.get(base) ?? [];
    if (!known.includes(options)) {
      known.push(options);
      observabilityByCtx.set(base, known);
    }
  };
  const bindScope = (scope: RequestScope | undefined, ctx: Ctx): BoundSinks => {
    rememberCtx(scope, ctx);
    const sinks = resolveSinks(options, ctx);
    if (scope !== undefined && !boundScopes.has(scope)) {
      boundScopes.add(scope);
      bindSinks(scope, sinks);
    }
    return sinks;
  };
  const ensureRequestSpan = (
    scope: RequestScope | undefined,
    snapshot: RequestSnapshot,
    sinks: BoundSinks,
  ): void => {
    if (states.get(snapshot)?.span !== undefined) {
      return;
    }
    safely(() => {
      const attributes: CtxSpanAttributes = {
        method: snapshot.method,
        path: pathOf(snapshot),
        requestId: snapshot.requestId,
        ...(scope === undefined
          ? { route: "unmatched", transport: "fetch" }
          : {
              route: scope.route,
              transport: scope.transport,
              ...(scope.trace.invalidTraceparent ? { traceparentInvalid: true } : {}),
            }),
      };
      const span = sinks.tracer?.startSpan(
        "http.request",
        attributes,
        scope === undefined
          ? undefined
          : {
              parentSpanId: scope.trace.parentSpanId,
              spanId: scope.trace.spanId,
              traceId: scope.trace.traceId,
            },
      );
      if (span !== undefined) {
        const state = states.get(snapshot) ?? {};
        state.span = span;
        states.set(snapshot, state);
        if (scope !== undefined) {
          scope.requestSpanEnds.push(() => {
            endRequestSpan(scope, snapshot, {
              durationMs: Math.max(0, performance.now() - scope.startedAt),
              status: scope.status ?? (states.get(snapshot)?.errorName === undefined ? 200 : 500),
            });
          });
        }
      }
    });
  };
  const endRequestSpan = (
    scope: RequestScope | undefined,
    snapshot: RequestSnapshot,
    response: { durationMs: number; status: number },
  ): void => {
    safely(() => {
      const state = states.get(snapshot);
      if (state?.span === undefined) {
        return;
      }
      state.span.end({
        durationMs: response.durationMs,
        route: scope?.route ?? "unmatched",
        status: response.status,
        transport: scope?.transport ?? "fetch",
        ...(state.errorName === undefined ? {} : { errorName: state.errorName }),
      });
      states.delete(snapshot);
    });
  };
  return { bindScope, endRequestSpan, ensureRequestSpan, states };
}

export function defineObservability<Ctx = unknown>(
  options: ObservabilityOptions<Ctx>,
): DispatchHooks<Ctx> {
  assertObservabilityOptions(options);
  const observability = createObservabilityState(options);
  const bindScope = observability.bindScope.bind(observability);
  const endRequestSpan = observability.endRequestSpan.bind(observability);
  const ensureRequestSpan = observability.ensureRequestSpan.bind(observability);
  const { states } = observability;
  return {
    onAfterError(error: unknown, snapshot: RequestSnapshot, ctx: Ctx, info: AfterErrorInfo): void {
      const errorName = error instanceof Error ? error.name : "NonError";
      const scope = scopeOfSnapshot(snapshot);
      const sinks = bindScope(scope, ctx);
      safely(() => {
        sinks.logger?.log({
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
        sinks.metrics?.increment("http_after_errors_total", {
          method: snapshot.method,
          route: info.route,
          transport: info.transport,
        });
      });
    },
    onError(error: unknown, snapshot: RequestSnapshot, ctx: Ctx): void {
      const errorName = error instanceof Error ? error.name : "NonError";
      const scope = scopeOfSnapshot(snapshot);
      const sinks = bindScope(scope, ctx);
      const state = states.get(snapshot) ?? {};
      state.errorName = errorName;
      states.set(snapshot, state);
      if (scope !== undefined) {
        scope.errorName = errorName;
      }
      ensureRequestSpan(scope, snapshot, sinks);
      safely(() => {
        sinks.logger?.log({
          ...correlationOf(scope),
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
        sinks.metrics?.increment("http_errors_total", {
          method: snapshot.method,
          ...labelsOf(scope),
        });
      });
    },
    onRequest(snapshot: RequestSnapshot, ctx: Ctx): void {
      const scope = scopeOfSnapshot(snapshot);
      const sinks = bindScope(scope, ctx);
      ensureRequestSpan(scope, snapshot, sinks);
    },
    onResponse(response: ResponseSnapshot, snapshot: RequestSnapshot, ctx: Ctx): void {
      const scope = scopeOfSnapshot(snapshot);
      const sinks = bindScope(scope, ctx);
      if (scope !== undefined) {
        scope.status = response.status;
      }
      ensureRequestSpan(scope, snapshot, sinks);
      const path = pathOf(snapshot);
      const labels = {
        method: snapshot.method,
        ...labelsOf(scope),
        status: String(response.status),
      };
      safely(() => {
        sinks.logger?.log({
          ...correlationOf(scope),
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
        sinks.metrics?.increment("http_requests_total", labels);
        sinks.metrics?.observe("http_request_duration_ms", response.durationMs, labels);
      });
      endRequestSpan(scope, snapshot, response);
    },
  };
}
