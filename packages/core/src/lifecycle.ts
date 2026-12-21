import { assertPositiveInteger } from "./assert.ts";
import { isRecord } from "./record.ts";
import { requestUrlParts } from "./routing/match.ts";

export type ShutdownSignal = "SIGINT" | "SIGTERM";

export interface LifecycleOptions {
  onShutdown?: (() => Promise<void> | void) | undefined;
  drainTimeoutMs?: number | undefined;
  signals?: readonly ShutdownSignal[] | false | undefined;
}

export interface Lifecycle {
  readonly shuttingDown: boolean;
  readonly drainTimeoutMs: number;
  readonly signals: readonly ShutdownSignal[] | false;
  readonly healthPaths: Set<string>;
  beginShutdown(): void;
  runShutdownHooks(): Promise<void>;
}

const DEFAULT_DRAIN_TIMEOUT_MS = 10_000;
const DEFAULT_HEALTH_TIMEOUT_MS = 5000;

export function defineLifecycle(options: LifecycleOptions = {}): Lifecycle {
  const drainTimeoutMs = options.drainTimeoutMs ?? DEFAULT_DRAIN_TIMEOUT_MS;
  assertPositiveInteger("lifecycle drainTimeoutMs", drainTimeoutMs);
  if (options.onShutdown !== undefined && typeof options.onShutdown !== "function") {
    throw new TypeError("lifecycle onShutdown must be a function");
  }
  const signals = options.signals ?? ["SIGTERM", "SIGINT"];
  if (signals !== false) {
    if (!Array.isArray(signals)) {
      throw new TypeError("lifecycle signals must be an array or false");
    }
    const declared: readonly unknown[] = signals;
    for (const signal of declared) {
      if (signal !== "SIGTERM" && signal !== "SIGINT") {
        throw new Error(`lifecycle signals must name SIGTERM or SIGINT: ${String(signal)}`);
      }
    }
    if (new Set(signals).size !== signals.length) {
      throw new Error("lifecycle signals must not repeat a signal");
    }
  }
  const state = { hooks: null as Promise<void> | null, shuttingDown: false },
    healthPaths = new Set<string>();
  function runShutdownHooks(): Promise<void> {
    state.shuttingDown = true;
    state.hooks ??= Promise.resolve().then(async () => {
      await options.onShutdown?.();
    });
    return state.hooks;
  }
  return {
    beginShutdown(): void {
      state.shuttingDown = true;
    },
    drainTimeoutMs,
    healthPaths,
    runShutdownHooks,
    get shuttingDown(): boolean {
      return state.shuttingDown;
    },
    signals: signals === false ? false : Object.freeze([...signals]),
  };
}

function isLifecycle(value: unknown): value is Lifecycle {
  return (
    isRecord(value) &&
    typeof value.beginShutdown === "function" &&
    typeof value.runShutdownHooks === "function" &&
    typeof value.shuttingDown === "boolean" &&
    typeof value.drainTimeoutMs === "number" &&
    value.healthPaths instanceof Set
  );
}

export function assertLifecycle(value: unknown): Lifecycle {
  if (!isLifecycle(value)) {
    throw new TypeError("lifecycle must be the result of defineLifecycle(...)");
  }
  return value;
}

export type HealthCheckResult = boolean | { ok: boolean; detail?: string };

export type HealthCheck<Ctx = unknown> = (
  ctx: Readonly<Ctx>,
) => HealthCheckResult | Promise<HealthCheckResult>;

export interface HealthOptions<Ctx = unknown> {
  livenessPath?: string | undefined;
  readinessPath?: string | undefined;
  checks?: Readonly<Record<string, HealthCheck<Ctx>>> | undefined;
  timeoutMs?: number | undefined;
  lifecycle?: Lifecycle | undefined;
}

export interface HealthDeclaration<Ctx = unknown> {
  readonly livenessPath: string;
  readonly readinessPath: string;
  readonly checks: Readonly<Record<string, HealthCheck<Ctx>>>;
  readonly timeoutMs: number;
  readonly lifecycle: Lifecycle;
}

function assertHealthPath(label: string, path: string): string {
  if (typeof path !== "string") {
    throw new TypeError(
      `health ${label} must be an absolute path other than "/" without a query or fragment: ${JSON.stringify(path)}`,
    );
  }
  if (
    !path.startsWith("/") ||
    path === "/" ||
    path.includes("?") ||
    path.includes("#") ||
    path.includes("//")
  ) {
    throw new Error(
      `health ${label} must be an absolute path other than "/" without a query or fragment: ${JSON.stringify(path)}`,
    );
  }
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

export function defineHealth<Ctx = unknown>(
  options: HealthOptions<Ctx> = {},
): HealthDeclaration<Ctx> {
  const livenessPath = assertHealthPath("livenessPath", options.livenessPath ?? "/healthz"),
    readinessPath = assertHealthPath("readinessPath", options.readinessPath ?? "/readyz"),
    timeoutMs = options.timeoutMs ?? DEFAULT_HEALTH_TIMEOUT_MS,
    lifecycle =
      options.lifecycle === undefined ? defineLifecycle() : assertLifecycle(options.lifecycle),
    checks = options.checks ?? {};
  if (livenessPath === readinessPath) {
    throw new Error("health livenessPath and readinessPath must differ");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 60_000) {
    throw new Error("health timeoutMs must be an integer from 1 to 60000");
  }
  if (!isRecord(checks)) {
    throw new TypeError("health checks must be an object");
  }
  for (const [name, check] of Object.entries(checks)) {
    if (name === "shutdown") {
      throw new Error('health check name "shutdown" is reserved for the lifecycle state');
    }
    if (typeof check !== "function") {
      throw new TypeError(`health check ${JSON.stringify(name)} must be a function`);
    }
    if (name.length === 0) {
      throw new Error(`health check ${JSON.stringify(name)} must be a function`);
    }
  }
  lifecycle.healthPaths.add(livenessPath);
  lifecycle.healthPaths.add(readinessPath);
  return Object.freeze({
    checks: Object.freeze({ ...checks }),
    lifecycle,
    livenessPath,
    readinessPath,
    timeoutMs,
  });
}

function isHealthDeclaration(value: unknown): value is HealthDeclaration<never> {
  return (
    isRecord(value) &&
    typeof value.livenessPath === "string" &&
    typeof value.readinessPath === "string" &&
    typeof value.timeoutMs === "number" &&
    isRecord(value.checks) &&
    isLifecycle(value.lifecycle)
  );
}

export function assertHealthDeclaration(value: unknown): HealthDeclaration<never> {
  if (!isHealthDeclaration(value)) {
    throw new TypeError("health must be the result of defineHealth(...)");
  }
  return value;
}

export interface HealthCheckOutcome {
  ok: boolean;
  detail?: string;
}

export interface HealthOutcome {
  status: 200 | 503;
  body: { status: "ok" | "error"; checks: Record<string, HealthCheckOutcome> };
}

async function runCheck(
  check: HealthCheck<never>,
  ctx: unknown,
  timeoutMs: number,
): Promise<HealthCheckOutcome> {
  const timerState: { timer: ReturnType<typeof setTimeout> | undefined } = { timer: undefined };
  try {
    const result = await Promise.race([
      Promise.resolve().then(async () => {
        const checked = await check(ctx as never);
        return checked;
      }),
      new Promise<"timeout">((resolvePromise) => {
        timerState.timer = setTimeout(() => {
          resolvePromise("timeout");
        }, timeoutMs);
      }),
    ]);
    if (result === "timeout") {
      return { detail: "timed out", ok: false };
    }
    if (typeof result === "boolean") {
      return { ok: result };
    }
    if (isRecord(result) && typeof result.ok === "boolean") {
      return typeof result.detail === "string"
        ? { detail: result.detail, ok: result.ok }
        : { ok: result.ok };
    }
    return { detail: "check returned an invalid result", ok: false };
  } catch (error) {
    return { detail: error instanceof Error ? error.name : "check failed", ok: false };
  } finally {
    clearTimeout(timerState.timer);
  }
}

export async function runHealth<Ctx>(
  declaration: HealthDeclaration<Ctx>,
  kind: "liveness" | "readiness",
  ctx: Ctx,
): Promise<HealthOutcome> {
  const outcome = await runHealthUnchecked(declaration, kind, ctx);
  return outcome;
}

async function runHealthUnchecked(
  declaration: HealthDeclaration<never>,
  kind: "liveness" | "readiness",
  ctx: unknown,
): Promise<HealthOutcome> {
  if (kind === "liveness") {
    return { body: { checks: {}, status: "ok" }, status: 200 };
  }
  const entries = Object.entries(declaration.checks),
    outcomes = await Promise.all(
      entries.map(async ([name, check]): Promise<[string, HealthCheckOutcome]> => [
        name,
        await runCheck(check, ctx, declaration.timeoutMs),
      ]),
    ),
    checks: Record<string, HealthCheckOutcome> = {};
  for (const [name, outcome] of outcomes) {
    checks[name] = outcome;
  }
  if (declaration.lifecycle.shuttingDown) {
    checks.shutdown = { detail: "shutting down", ok: false };
  }
  const ok = Object.values(checks).every((outcome) => outcome.ok);
  return { body: { checks, status: ok ? "ok" : "error" }, status: ok ? 200 : 503 };
}

export async function healthResponse(
  declaration: HealthDeclaration<never>,
  request: Request,
  ctx: () => unknown,
): Promise<Response | null> {
  const { pathname } = requestUrlParts(request.url);
  let kind: "liveness" | "readiness" | null = null;
  if (pathname === declaration.livenessPath) {
    kind = "liveness";
  } else if (pathname === declaration.readinessPath) {
    kind = "readiness";
  }
  if (kind === null) {
    return null;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return Response.json(
      { error: "method_not_allowed" },
      { headers: { allow: "GET, HEAD" }, status: 405 },
    );
  }
  const outcome = await runHealthUnchecked(declaration, kind, await ctx());
  if (request.method === "HEAD") {
    return new Response(null, {
      headers: { "cache-control": "no-store" },
      status: outcome.status,
    });
  }
  return Response.json(outcome.body, {
    headers: { "cache-control": "no-store" },
    status: outcome.status,
  });
}
