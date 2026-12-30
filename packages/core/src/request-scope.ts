import { requestSnapshot, type AfterErrorInfo, type RequestSnapshot } from "./hooks.ts";
import { requestRegistry } from "./request-registry.ts";
import { isWorkersRuntime } from "./store-scope.ts";

export type AfterBestEffortTask = () => Promise<void> | void;

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

export type AfterRegistration = ((promise: Promise<void>) => void) | "track" | "unavailable";

export interface TraceContext {
  invalidTraceparent: boolean;
  parentSpanId: string | null;
  sampled: boolean;
  spanId: string;
  traceId: string;
}

export interface RequestScope {
  afterTasks: AfterBestEffortTask[];
  cachedView: { base: object; view: object } | null;
  flushed: boolean;
  kind: "http" | "job";
  method: string;
  onAfterError: ((error: unknown, info: AfterErrorInfo) => void) | null;
  registerAfter: AfterRegistration;
  requestId: string;
  route: string;
  snapshot: RequestSnapshot;
  trace: TraceContext;
  transport: string;
}

export interface RequestCtxFields {
  afterBestEffort(task: AfterBestEffortTask): void;
}

export type RequestCtx<Base> = Base & RequestCtxFields;

const TRACEPARENT =
  /^(?<version>[0-9a-f]{2})-(?<traceId>[0-9a-f]{32})-(?<parentSpanId>[0-9a-f]{16})-(?<flags>[0-9a-f]{2})(?<extra>-.*)?$/u;
const ZERO_TRACE_ID = "0".repeat(32);
const ZERO_SPAN_ID = "0".repeat(16);

function randomHex(bytes: number): string {
  for (;;) {
    const values = crypto.getRandomValues(new Uint8Array(bytes));
    if (values.some((value) => value !== 0)) {
      return [...values].map((value) => value.toString(16).padStart(2, "0")).join("");
    }
  }
}

export function newTraceId(): string {
  return randomHex(16);
}

export function newSpanId(): string {
  return randomHex(8);
}

interface ParsedTraceparent {
  parentSpanId: string;
  sampled: boolean;
  traceId: string;
}

export function parseTraceparent(value: string | null): ParsedTraceparent | "invalid" | null {
  if (value === null) {
    return null;
  }
  const match = TRACEPARENT.exec(value);
  if (match?.groups === undefined) {
    return "invalid";
  }
  const { extra, flags, parentSpanId, traceId, version } = match.groups as {
    extra?: string;
    flags: string;
    parentSpanId: string;
    traceId: string;
    version: string;
  };
  if (
    version === "ff" ||
    traceId === ZERO_TRACE_ID ||
    parentSpanId === ZERO_SPAN_ID ||
    (version === "00" && extra !== undefined)
  ) {
    return "invalid";
  }
  return {
    parentSpanId,
    sampled: "13579bdf".includes(flags.charAt(1)),
    traceId,
  };
}

export function formatTraceparent(traceId: string, spanId: string, sampled: boolean): string {
  return `00-${traceId}-${spanId}-${sampled ? "01" : "00"}`;
}

function traceContextOf(incoming: string | null): TraceContext {
  const parsed = parseTraceparent(incoming);
  if (parsed === null || parsed === "invalid") {
    return {
      invalidTraceparent: parsed === "invalid",
      parentSpanId: null,
      sampled: true,
      spanId: newSpanId(),
      traceId: newTraceId(),
    };
  }
  return {
    invalidTraceparent: false,
    parentSpanId: parsed.parentSpanId,
    sampled: parsed.sampled,
    spanId: newSpanId(),
    traceId: parsed.traceId,
  };
}

const pendingAfter = new Set<Promise<void>>();
const drainWaiters: (() => void)[] = [];

function checkAfterDrain(): void {
  if (pendingAfter.size === 0) {
    for (const resolve of drainWaiters.splice(0)) {
      resolve();
    }
  }
}

function trackAfter(promise: Promise<void>): void {
  pendingAfter.add(promise);
  void promise.then(() => {
    pendingAfter.delete(promise);
    checkAfterDrain();
  });
}

export async function drainAfterBestEffort(timeoutMs = 10_000): Promise<void> {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
    throw new Error("drainAfterBestEffort timeoutMs must be a positive integer");
  }
  if (pendingAfter.size === 0) {
    return;
  }
  const state: { timer: ReturnType<typeof setTimeout> | null } = { timer: null };
  await Promise.race([
    new Promise<void>((resolvePromise) => {
      drainWaiters.push(resolvePromise);
    }),
    new Promise<void>((resolvePromise) => {
      state.timer = setTimeout(resolvePromise, timeoutMs);
      state.timer.unref();
    }),
  ]);
  clearTimeout(state.timer as ReturnType<typeof setTimeout>);
}

export function pendingAfterCount(): number {
  return pendingAfter.size;
}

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
    afterTasks: [],
    cachedView: null,
    flushed: false,
    kind: "http",
    method: request.method,
    onAfterError: null,
    registerAfter: registration ?? "track",
    requestId: snapshot.requestId,
    route: "unmatched",
    snapshot,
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
    afterTasks: [],
    cachedView: null,
    flushed: false,
    kind: "job",
    method: "",
    onAfterError: null,
    registerAfter: args.registerAfter ?? "track",
    requestId: args.requestId,
    route: args.jobName,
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

function startAfterTask(scope: RequestScope, task: AfterBestEffortTask): void {
  const spanId = newSpanId();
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
    reportAfterError(scope, error, spanId);
    return;
  }
  void (async (): Promise<void> => {
    try {
      await task();
    } catch (error) {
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
  if (scope.flushed) {
    startAfterTask(scope, task);
    return;
  }
  scope.afterTasks.push(task);
}

export function flushAfter(scope: RequestScope): void {
  scope.flushed = true;
  for (const task of scope.afterTasks.splice(0)) {
    startAfterTask(scope, task);
  }
}

const RESERVED_FIELDS = ["afterBestEffort"] as const;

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
  };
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
