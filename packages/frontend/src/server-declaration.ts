import type {
  DispatchHooks,
  HealthDeclaration,
  AnyJobsDeclaration,
  Lifecycle,
} from "@kamski-js/core";
import {
  assertHealthDeclaration,
  assertJobsDeclaration,
  assertLifecycle,
  isRecord,
  unknownKeyOf,
} from "@kamski-js/core/internal";
import type { PageCacheStoreDeclaration } from "@kamski-js/stores";

export interface ServerContext {
  site: string | undefined;
}

export interface ServerDeclaration<Ctx = Record<string, unknown>> {
  createCtx(
    env?: unknown,
    server?: ServerContext,
  ): Omit<Ctx, "jobQueue"> | Promise<Omit<Ctx, "jobQueue">>;
  hooks?: DispatchHooks<Ctx>;
  pageCacheStore?: PageCacheStoreDeclaration;
  health?: HealthDeclaration<Ctx>;
  lifecycle?: Lifecycle;
  jobs?: AnyJobsDeclaration<Ctx>;
}

export function defineServer<Ctx>(declaration: ServerDeclaration<Ctx>): ServerDeclaration<Ctx> {
  return declaration;
}

function isServerDeclaration(
  value: Record<string, unknown>,
): value is ServerDeclaration & Record<string, unknown> {
  return typeof value.createCtx === "function";
}

function assertPageCacheStoreDeclaration(declaration: unknown): void {
  if (typeof declaration === "function") {
    return;
  }
  if (
    isRecord(declaration) &&
    typeof declaration.get === "function" &&
    typeof declaration.set === "function" &&
    typeof declaration.invalidateTags === "function"
  ) {
    return;
  }
  throw new TypeError(
    "kamski server file pageCacheStore must be a page cache store (get/set/invalidateTags) or a function returning one",
  );
}

function assertHooksDeclaration(hooks: unknown): void {
  if (!isRecord(hooks)) {
    throw new TypeError("kamski server declaration hooks must be an object");
  }
  for (const key of Object.keys(hooks)) {
    if (key !== "onRequest" && key !== "onResponse" && key !== "onError") {
      throw new Error(
        `kamski server declaration hooks has an unknown field "${key}": known fields are onRequest, onResponse, onError`,
      );
    }
    if (hooks[key] !== undefined && typeof hooks[key] !== "function") {
      throw new TypeError(`kamski server declaration hooks.${key} must be a function`);
    }
  }
}

function assertHealthLifecycle(value: Record<string, unknown>): void {
  const health = value.health === undefined ? undefined : assertHealthDeclaration(value.health),
    lifecycle = value.lifecycle === undefined ? undefined : assertLifecycle(value.lifecycle);
  if (health !== undefined && lifecycle !== undefined && health.lifecycle !== lifecycle) {
    throw new Error(
      "kamski server declaration health and lifecycle must share one lifecycle: pass the same defineLifecycle result to defineHealth and defineServer",
    );
  }
}

export function assertServerDeclaration(value: unknown): ServerDeclaration {
  if (!isRecord(value)) {
    throw new TypeError(
      "kamski server file must default-export the result of defineServer({ createCtx, ... })",
    );
  }
  const key = unknownKeyOf(value, [
    "createCtx",
    "hooks",
    "pageCacheStore",
    "health",
    "lifecycle",
    "jobs",
  ]);
  if (key !== undefined) {
    throw new Error(
      `kamski server declaration has an unknown field "${key}": known fields are createCtx, hooks, pageCacheStore, health, lifecycle, jobs`,
    );
  }
  if (value.hooks !== undefined) {
    assertHooksDeclaration(value.hooks);
  }
  if (value.pageCacheStore !== undefined) {
    assertPageCacheStoreDeclaration(value.pageCacheStore);
  }
  assertHealthLifecycle(value);
  if (value.jobs !== undefined) {
    assertJobsDeclaration(value.jobs);
  }
  if (!isServerDeclaration(value)) {
    throw new TypeError("kamski server declaration must declare createCtx as a function");
  }
  return value;
}
