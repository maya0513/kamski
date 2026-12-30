import { requestSnapshot, type AfterErrorInfo, type RequestSnapshot } from "./hooks.ts";
import { requestRegistry } from "./request-registry.ts";
import { isWorkersRuntime } from "./store-scope.ts";
import { logToScope, runSpan, scopedFetch, scopedJobQueue, startChildSpan } from "./trace-scope.ts";
import { traceContextOf, type TraceContext } from "./traceparent.ts";
import { trackAfter } from "./after-drain.ts";

export { drainAfterBestEffort, pendingAfterCount } from "./after-drain.ts";

export {
  formatTraceparent,
  newSpanId,
  newTraceId,
  parseTraceparent,
  type TraceContext,
} from "./traceparent.ts";

export type AfterBestEffortTask = () => Promise<void> | void;

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

export type AfterRegistration = ((promise: Promise<void>) => void) | "track" | "unavailable";

export type CtxLogLevel = "debug" | "info" | "warn" | "error";
export type CtxLogFields = Record<string, unknown>;
export type CtxSpanAttributes = Record<string, string | number | boolean>;

export interface CtxSpan {
  readonly spanId: string;
  readonly traceId: string;
  log(level: CtxLogLevel, event: string, fields?: CtxLogFields): void;
  setAttributes(attributes: CtxSpanAttributes): void;
  span<T>(name: string, run: (span: CtxSpan) => Promise<T> | T): Promise<T>;
  span<T>(
    name: string,
    attributes: CtxSpanAttributes,
    run: (span: CtxSpan) => Promise<T> | T,
  ): Promise<T>;
}

export interface ScopeSpan {
  end(attributes?: CtxSpanAttributes): void;
}

export interface ScopeSpanContext {
  parentSpanId: string | null;
  spanId: string;
  traceId: string;
}

export interface ScopeLogger {
  log(record: { event: string; level: CtxLogLevel; [key: string]: unknown }): void;
}

export interface ScopeMetrics {
  increment(name: string, labels?: Record<string, string>): void;
  observe(name: string, value: number, labels?: Record<string, string>): void;
}

export interface ScopeTracer {
  startSpan(name: string, attributes?: CtxSpanAttributes, context?: ScopeSpanContext): ScopeSpan;
}

export interface BoundSinks {
  logger?: ScopeLogger | undefined;
  metrics?: ScopeMetrics | undefined;
  tracer?: ScopeTracer | undefined;
}

export interface RequestScope {
  activeSpanId: string | null;
  afterTasks: { parentSpanId: string; task: AfterBestEffortTask }[];
  cachedView: { base: object; view: object } | null;
  errorName: string | null;
  flushed: boolean;
  kind: "http" | "job";
  method: string;
  onAfterError: ((error: unknown, info: AfterErrorInfo) => void) | null;
  registerAfter: AfterRegistration;
  requestId: string;
  requestSpanEnds: (() => void)[];
  route: string;
  sinks: BoundSinks[];
  snapshot: RequestSnapshot;
  startedAt: number;
  status: number | null;
  trace: TraceContext;
  transport: string;
}

export interface RequestCtxFields {
  afterBestEffort(task: AfterBestEffortTask): void;
  fetch: typeof fetch;
  log(level: CtxLogLevel, event: string, fields?: CtxLogFields): void;
  span<T>(name: string, run: (span: CtxSpan) => Promise<T> | T): Promise<T>;
  span<T>(
    name: string,
    attributes: CtxSpanAttributes,
    run: (span: CtxSpan) => Promise<T> | T,
  ): Promise<T>;
}

export type RequestCtx<Base> = Base & RequestCtxFields;

function registrationOf(options: {
  execution?: ExecutionContextLike | undefined;
  registerAfter?: AfterRegistration | undefined;
}): AfterRegistration | undefined {
  if (options.execution !== undefined) {
    if (typeof options.execution.waitUntil !== "function") {
      throw new TypeError("execution context must declare waitUntil(promise)");
    }
    const { execution } = options;
    return (promise: Promise<void>): void => {
      execution.waitUntil(promise);
    };
  }
  return options.registerAfter;
}

const scopes = requestRegistry<RequestScope>(Symbol.for("kamski.requestScope"));
const snapshotScopes = new WeakMap<RequestSnapshot, RequestScope>();

export function beginRequestScope(
  request: Request,
  options: {
    execution?: ExecutionContextLike | undefined;
    registerAfter?: AfterRegistration | undefined;
    transport?: string | undefined;
  } = {},
): RequestScope {
  const registration = registrationOf(options);
  const existing = scopes.get(request);
  if (existing !== undefined) {
    if (registration !== undefined) {
      existing.registerAfter = registration;
    }
    if (options.transport !== undefined) {
      existing.transport = options.transport;
    }
    return existing;
  }
  const snapshot = requestSnapshot(request);
  const scope: RequestScope = {
    activeSpanId: null,
    afterTasks: [],
    cachedView: null,
    errorName: null,
    flushed: false,
    kind: "http",
    method: request.method,
    onAfterError: null,
    registerAfter: registration ?? "track",
    requestId: snapshot.requestId,
    requestSpanEnds: [],
    route: "unmatched",
    sinks: [],
    snapshot,
    startedAt: performance.now(),
    status: null,
    trace: traceContextOf(request.headers.get("traceparent")),
    transport: options.transport ?? "fetch",
  };
  scopes.set(request, scope);
  snapshotScopes.set(snapshot, scope);
  return scope;
}

export function scopeOfRequest(request: Request): RequestScope | undefined {
  return scopes.get(request);
}

export function scopeOfSnapshot(snapshot: RequestSnapshot): RequestScope | undefined {
  return snapshotScopes.get(snapshot);
}

export function beginJobScope(args: {
  jobName: string;
  registerAfter?: AfterRegistration | undefined;
  requestId: string;
  traceparent?: string | null | undefined;
}): RequestScope {
  return {
    activeSpanId: null,
    afterTasks: [],
    cachedView: null,
    errorName: null,
    flushed: false,
    kind: "job",
    method: "",
    onAfterError: null,
    registerAfter: args.registerAfter ?? "track",
    requestId: args.requestId,
    requestSpanEnds: [],
    route: args.jobName,
    sinks: [],
    startedAt: performance.now(),
    status: null,
    snapshot: Object.freeze({
      headers: new Headers(),
      method: "",
      requestId: args.requestId,
      url: "http://kamski.invalid/job",
    }),
    trace: traceContextOf(args.traceparent ?? null),
    transport: "job",
  };
}

function assertAfterRegistrable(scope: RequestScope): void {
  if (scope.registerAfter === "unavailable") {
    throw new Error(
      "afterBestEffort cannot be registered on this transport: there is no response to run after, so enqueue a job for work that must happen",
    );
  }
  if (scope.registerAfter === "track" && isWorkersRuntime()) {
    throw new Error(
      "afterBestEffort cannot be registered without an execution context on Workers: pass the fetch execution context so the task can be registered with waitUntil, or enqueue a job for work that must happen",
    );
  }
}

function reportAfterError(scope: RequestScope, error: unknown, spanId: string): void {
  const info: AfterErrorInfo = {
    route: scope.route,
    spanId,
    traceId: scope.trace.traceId,
    transport: scope.transport,
  };
  if (scope.onAfterError === null) {
    console.error("afterBestEffort task failed", error);
    return;
  }
  try {
    scope.onAfterError(error, info);
  } catch {
    console.error("afterBestEffort task failed", error);
  }
}

function startAfterTask(
  scope: RequestScope,
  task: AfterBestEffortTask,
  parentSpanId: string,
): void {
  const started = startChildSpan(
    scope,
    scope.kind === "job" ? "job.after" : "http.after",
    {},
    parentSpanId,
  );
  const { spanId } = started;
  const held: { resolve: (() => void) | null } = { resolve: null };
  const promise = new Promise<void>((resolvePromise) => {
    held.resolve = resolvePromise;
  });
  try {
    if (typeof scope.registerAfter === "function") {
      scope.registerAfter(promise);
    } else {
      trackAfter(promise);
    }
  } catch (error) {
    held.resolve?.();
    started.end(error);
    reportAfterError(scope, error, spanId);
    return;
  }
  void (async (): Promise<void> => {
    try {
      await task();
      started.end();
    } catch (error) {
      started.end(error);
      reportAfterError(scope, error, spanId);
    } finally {
      held.resolve?.();
    }
  })();
}

export function afterBestEffort(scope: RequestScope, task: AfterBestEffortTask): void {
  if (typeof task !== "function") {
    throw new TypeError("afterBestEffort must declare a function to run after the response");
  }
  assertAfterRegistrable(scope);
  const parentSpanId = scope.activeSpanId ?? scope.trace.spanId;
  if (scope.flushed) {
    startAfterTask(scope, task, parentSpanId);
    return;
  }
  scope.afterTasks.push({ parentSpanId, task });
}

export function flushAfter(scope: RequestScope): void {
  scope.flushed = true;
  for (const entry of scope.afterTasks.splice(0)) {
    startAfterTask(scope, entry.task, entry.parentSpanId);
  }
  for (const end of scope.requestSpanEnds.splice(0)) {
    end();
  }
}

export async function withRequestSpan<T>(
  request: Request,
  name: string,
  options: { route?: string; transport?: string },
  run: () => Promise<T> | T,
): Promise<T> {
  const scope = beginRequestScope(request, { transport: options.transport });
  if (options.route !== undefined) {
    scope.route = options.route;
  }
  const result = await runSpan(scope, name, {}, async () => {
    const value = await run();
    return value;
  });
  return result;
}

const RESERVED_FIELDS = ["afterBestEffort", "fetch", "log", "span"] as const;
const viewBases = new WeakMap<object, object>();

export function baseCtxOf(ctx: unknown): unknown {
  return typeof ctx === "object" && ctx !== null ? (viewBases.get(ctx) ?? ctx) : ctx;
}

export function scopedCtx<Ctx>(ctx: Ctx, scope: RequestScope): RequestCtx<Ctx> {
  if (typeof ctx !== "object" || ctx === null) {
    return ctx as RequestCtx<Ctx>;
  }
  if (scope.cachedView?.base === ctx) {
    return scope.cachedView.view as RequestCtx<Ctx>;
  }
  if (scope.cachedView?.view === ctx) {
    return ctx as RequestCtx<Ctx>;
  }
  for (const field of RESERVED_FIELDS) {
    if (field in ctx) {
      throw new Error(
        `ctx already declares ${field}: remove it so the framework can provide the request-scoped ${field}`,
      );
    }
  }
  const fields: Record<string, unknown> = {
    afterBestEffort: (task: AfterBestEffortTask): void => {
      afterBestEffort(scope, task);
    },
    fetch: scopedFetch(scope),
    log: (level: CtxLogLevel, event: string, fieldsArg?: CtxLogFields): void => {
      logToScope(scope, scope.activeSpanId ?? scope.trace.spanId, level, event, fieldsArg);
    },
    span: async (name: string, attributesOrRun: unknown, maybeRun?: unknown): Promise<unknown> =>
      runSpan(scope, name, attributesOrRun as never, maybeRun as never),
  };
  const jobQueue: unknown = Reflect.get(ctx, "jobQueue");
  if (
    typeof jobQueue === "object" &&
    jobQueue !== null &&
    typeof (jobQueue as { enqueue?: unknown }).enqueue === "function"
  ) {
    fields.jobQueue = scopedJobQueue(scope, jobQueue as never);
  }
  const view = new Proxy(ctx, {
    get: (target, property): unknown =>
      property in fields ? fields[property as string] : Reflect.get(target, property, target),
    getOwnPropertyDescriptor: (target, property): PropertyDescriptor | undefined =>
      property in fields
        ? { configurable: true, enumerable: true, value: fields[property as string] }
        : Reflect.getOwnPropertyDescriptor(target, property),
    has: (target, property): boolean => property in fields || Reflect.has(target, property),
    ownKeys: (target): (string | symbol)[] => [...Reflect.ownKeys(target), ...Object.keys(fields)],
    set: (target, property, value): boolean =>
      property in fields ? false : Reflect.set(target, property, value, target),
  });
  scope.cachedView = { base: ctx, view };
  viewBases.set(view, ctx);
  return view as RequestCtx<Ctx>;
}

export function requestCtx<Ctx>(
  ctx: Ctx,
  request: Request,
  options: {
    execution?: ExecutionContextLike | undefined;
    registerAfter?: AfterRegistration | undefined;
    transport?: string | undefined;
  } = {},
): RequestCtx<Ctx> {
  return scopedCtx(ctx, beginRequestScope(request, options));
}
