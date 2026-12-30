import { canonicalPathname } from "./routing/match.ts";

const LIFECYCLE_BRAND = Symbol.for("kamski.lifecycle");
const HEALTH_BRAND = Symbol.for("kamski.health");

export type ShutdownSignal = "SIGINT" | "SIGTERM";

export interface LifecycleOptions {
  drainTimeoutMs?: number;
  onShutdown?(): void | Promise<void>;
  signals?: ShutdownSignal[] | false;
}

export interface Lifecycle {
  readonly [LIFECYCLE_BRAND]: true;
  readonly drainTimeoutMs: number;
  readonly healthPaths: Set<string>;
  readonly shuttingDown: boolean;
  readonly signals: ShutdownSignal[] | false;
  beginShutdown(): void;
  runShutdownHooks(): Promise<void>;
}

function resolveSignals(declared: ShutdownSignal[] | false | undefined): ShutdownSignal[] | false {
  if (declared === undefined) {
    return ["SIGTERM", "SIGINT"];
  }
  if (declared === false) {
    return false;
  }
  const candidate: unknown = declared;
  if (!Array.isArray(candidate)) {
    throw new TypeError("lifecycle signals must be an array or false");
  }
  for (const signal of candidate) {
    if (signal !== "SIGTERM" && signal !== "SIGINT") {
      throw new Error("lifecycle signals must name SIGTERM or SIGINT");
    }
  }
  if (new Set(candidate).size !== candidate.length) {
    throw new Error("lifecycle signals must not repeat a signal");
  }
  return [...declared];
}

export function defineLifecycle(options: LifecycleOptions = {}): Lifecycle {
  const drainTimeoutMs = options.drainTimeoutMs ?? 10_000;
  if (!Number.isInteger(drainTimeoutMs) || drainTimeoutMs < 1) {
    throw new Error("lifecycle drainTimeoutMs must be a positive integer");
  }
  if (options.onShutdown !== undefined && typeof options.onShutdown !== "function") {
    throw new TypeError("lifecycle onShutdown must be a function");
  }
  const signals = resolveSignals(options.signals);
  let shuttingDown = false;
  const hooks: { promise: Promise<void> | null } = { promise: null };
  const lifecycle: Lifecycle = {
    [LIFECYCLE_BRAND]: true,
    drainTimeoutMs,
    healthPaths: new Set<string>(),
    signals,
    get shuttingDown(): boolean {
      return shuttingDown;
    },
    beginShutdown(): void {
      shuttingDown = true;
    },
    runShutdownHooks(): Promise<void> {
      shuttingDown = true;
      hooks.promise ??= Promise.resolve().then(() => options.onShutdown?.());
      return hooks.promise;
    },
  };
  return lifecycle;
}

function isLifecycle(value: unknown): value is Lifecycle {
  return (
    typeof value === "object" && value !== null && Reflect.get(value, LIFECYCLE_BRAND) === true
  );
}

export function assertLifecycle(value: unknown): Lifecycle {
  if (!isLifecycle(value)) {
    throw new TypeError("lifecycle must be declared with defineLifecycle()");
  }
  return value;
}

export interface HealthCheckResult {
  detail?: string;
  ok: boolean;
}

export type HealthCheckOutcome = HealthCheckResult;

export type HealthCheck<Ctx = unknown> = (
  ctx: Ctx,
) => boolean | HealthCheckResult | Promise<boolean | HealthCheckResult>;

export interface HealthOptions<Ctx = unknown> {
  checks?: Record<string, HealthCheck<Ctx>>;
  lifecycle?: Lifecycle;
  livenessPath?: string;
  readinessPath?: string;
  timeoutMs?: number;
}

export interface HealthDeclaration<Ctx = unknown> {
  readonly [HEALTH_BRAND]: true;
  readonly checks: Record<string, HealthCheck<Ctx>>;
  readonly lifecycle: Lifecycle | undefined;
  readonly livenessPath: string;
  readonly readinessPath: string;
  readonly timeoutMs: number;
}

export interface HealthOutcome {
  body: {
    checks: Record<string, HealthCheckResult>;
    status: "error" | "ok";
  };
  status: number;
}

function hasControlChar(value: string): boolean {
  for (const char of value) {
    if (char <= "\u001F" || char === "\u007F") {
      return true;
    }
  }
  return false;
}

function healthPath(value: string | undefined, fallback: string, name: string): string {
  const path = value ?? fallback;
  if (typeof path !== "string") {
    throw new TypeError(`health ${name} must be an absolute path such as "/healthz"`);
  }
  if (
    !path.startsWith("/") ||
    path === "/" ||
    canonicalPathname(path) !== path ||
    /[?#\\\s]/u.test(path) ||
    hasControlChar(path)
  ) {
    throw new Error(
      `health ${name} must be an absolute path such as "/healthz", written without a trailing slash or consecutive slashes`,
    );
  }
  return path;
}

export function defineHealth<Ctx = unknown>(
  options: HealthOptions<Ctx> = {},
): HealthDeclaration<Ctx> {
  const livenessPath = healthPath(options.livenessPath, "/healthz", "livenessPath");
  const readinessPath = healthPath(options.readinessPath, "/readyz", "readinessPath");
  if (livenessPath === readinessPath) {
    throw new Error("health livenessPath and readinessPath must differ");
  }
  const timeoutMs = options.timeoutMs ?? 5000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    throw new Error("health timeoutMs must be an integer from 1 to 60000");
  }
  const checks = options.checks ?? {};
  const checksCandidate: unknown = checks;
  if (
    typeof checksCandidate !== "object" ||
    checksCandidate === null ||
    Array.isArray(checksCandidate)
  ) {
    throw new TypeError("health checks must be an object of check functions");
  }
  for (const [name, check] of Object.entries(checks)) {
    if (name === "shutdown") {
      throw new Error('health check name "shutdown" is reserved');
    }
    if (name === "" || typeof check !== "function") {
      throw new TypeError(`health check "${name}" must be a function`);
    }
  }
  const lifecycle =
    options.lifecycle === undefined ? undefined : assertLifecycle(options.lifecycle);
  const health: HealthDeclaration<Ctx> = Object.freeze({
    [HEALTH_BRAND]: true as const,
    checks: Object.freeze({ ...checks }),
    lifecycle,
    livenessPath,
    readinessPath,
    timeoutMs,
  });
  lifecycle?.healthPaths.add(livenessPath);
  lifecycle?.healthPaths.add(readinessPath);
  return health;
}

function isHealthDeclaration<Ctx>(value: unknown): value is HealthDeclaration<Ctx> {
  return typeof value === "object" && value !== null && Reflect.get(value, HEALTH_BRAND) === true;
}

export function assertHealthDeclaration<Ctx = unknown>(value: unknown): HealthDeclaration<Ctx> {
  if (!isHealthDeclaration<Ctx>(value)) {
    throw new TypeError("health must be declared with defineHealth()");
  }
  return value;
}

async function runCheck<Ctx>(
  check: HealthCheck<Ctx>,
  ctx: Ctx,
  timeoutMs: number,
): Promise<HealthCheckResult> {
  const state: { timer: ReturnType<typeof setTimeout> | null } = { timer: null };
  try {
    const result = await Promise.race([
      Promise.resolve().then(() => check(ctx)),
      new Promise<"timed-out">((resolvePromise) => {
        state.timer = setTimeout(() => {
          resolvePromise("timed-out");
        }, timeoutMs);
      }),
    ]);
    if (result === "timed-out") {
      return { detail: "timed out", ok: false };
    }
    if (typeof result === "boolean") {
      return { ok: result };
    }
    const candidate: unknown = result;
    if (
      typeof candidate === "object" &&
      candidate !== null &&
      typeof Reflect.get(candidate, "ok") === "boolean" &&
      (Reflect.get(candidate, "detail") === undefined ||
        typeof Reflect.get(candidate, "detail") === "string")
    ) {
      return result.detail === undefined
        ? { ok: result.ok }
        : { detail: result.detail, ok: result.ok };
    }
    return { detail: "check returned an invalid result", ok: false };
  } catch (error) {
    return {
      detail: error instanceof Error ? error.name : "check failed",
      ok: false,
    };
  } finally {
    clearTimeout(state.timer as ReturnType<typeof setTimeout>);
  }
}

export async function runHealth<Ctx>(
  health: HealthDeclaration<Ctx>,
  kind: "liveness" | "readiness",
  ctx: Ctx,
): Promise<HealthOutcome> {
  if (kind === "liveness") {
    return { body: { checks: {}, status: "ok" }, status: 200 };
  }
  const entries = Object.entries(health.checks).toSorted(([a], [b]) => a.localeCompare(b));
  const results = await Promise.all(
    entries.map(
      async ([name, check]) => [name, await runCheck(check, ctx, health.timeoutMs)] as const,
    ),
  );
  const checks: Record<string, HealthCheckResult> = {};
  for (const [name, result] of results) {
    checks[name] = result;
  }
  if (health.lifecycle?.shuttingDown === true) {
    checks.shutdown = { detail: "shutting down", ok: false };
  }
  const ok = Object.values(checks).every((check) => check.ok);
  return {
    body: { checks, status: ok ? "ok" : "error" },
    status: ok ? 200 : 503,
  };
}

function requestPathname(request: Request): string | null {
  try {
    return new URL(request.url).pathname;
  } catch {
    return null;
  }
}

function healthKind<Ctx>(
  health: HealthDeclaration<Ctx>,
  pathname: string,
): "liveness" | "readiness" | undefined {
  if (pathname === health.livenessPath) {
    return "liveness";
  }
  return pathname === health.readinessPath ? "readiness" : undefined;
}

function asCtx<Ctx>(value: unknown, health: HealthDeclaration<Ctx>): Ctx;
function asCtx(value: unknown): unknown {
  return value;
}

function isCtxFactory<Ctx>(value: unknown): value is () => Ctx | Promise<Ctx> {
  return typeof value === "function";
}

function resolveHealthCtx<Ctx>(
  health: HealthDeclaration<Ctx>,
  kind: "liveness" | "readiness",
  ctx: unknown,
): Promise<Ctx> {
  return kind === "readiness" && isCtxFactory<Ctx>(ctx)
    ? Promise.resolve(ctx())
    : Promise.resolve(asCtx(ctx, health));
}

export async function healthResponse<Ctx>(
  health: HealthDeclaration<Ctx>,
  request: Request,
  ctx: unknown,
): Promise<Response | null> {
  const pathname = requestPathname(request);
  if (pathname === null) {
    return null;
  }
  const canonical = canonicalPathname(pathname);
  const kind = healthKind(health, canonical);
  if (kind === undefined) {
    return null;
  }
  if (canonical !== pathname) {
    const { search } = new URL(request.url);
    return new Response(null, {
      headers: { "cache-control": "no-store", location: `${canonical}${search}` },
      status: 308,
    });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return Response.json(
      { error: "method_not_allowed" },
      {
        headers: { allow: "GET, HEAD", "cache-control": "no-store" },
        status: 405,
      },
    );
  }
  const resolvedCtx = await resolveHealthCtx(health, kind, ctx);
  const outcome = await runHealth(health, kind, resolvedCtx);
  const body = JSON.stringify(outcome.body);
  return new Response(request.method === "HEAD" ? null : body, {
    headers: {
      "cache-control": "no-store",
      "content-length": String(new TextEncoder().encode(body).length),
      "content-type": "application/json",
    },
    status: outcome.status,
  });
}
