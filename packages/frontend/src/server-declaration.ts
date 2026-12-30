import type { DispatchHooks, HealthDeclaration, JobsDeclaration, Lifecycle } from "@kamski-js/core";
import {
  assertHealthDeclaration,
  assertJobsDeclaration,
  assertLifecycle,
} from "@kamski-js/core/internal";
import type { PageCacheStoreDeclaration } from "@kamski-js/stores";
import { assertPageCacheStoreDeclaration } from "@kamski-js/stores/internal";
import { isRecord } from "./config-helpers.ts";

export interface ServerContext {
  site: string | undefined;
}

export interface ServerDeclaration<Ctx = unknown> {
  createCtx(
    env: never,
    server?: ServerContext,
  ): Omit<Ctx, "afterBestEffort" | "fetch" | "jobQueue" | "log" | "span">;
  health?: HealthDeclaration<Ctx> | undefined;
  hooks?: DispatchHooks<Ctx> | undefined;
  jobs?: JobsDeclaration<never> | undefined;
  lifecycle?: Lifecycle | undefined;
  pageCacheStore?: PageCacheStoreDeclaration | undefined;
}

const KNOWN_FIELDS = ["createCtx", "hooks", "pageCacheStore", "health", "lifecycle", "jobs"];
const HOOK_NAMES = ["onRequest", "onResponse", "onError", "onAfterError"];

export function defineServer<Ctx>(declaration: ServerDeclaration<Ctx>): ServerDeclaration<Ctx> {
  return declaration;
}

function isServerDeclaration<Ctx>(
  value: Record<string, unknown>,
): value is Record<string, unknown> & ServerDeclaration<Ctx> {
  return typeof value.createCtx === "function";
}

export function assertServerDeclaration<Ctx = unknown>(value: unknown): ServerDeclaration<Ctx> {
  if (value === undefined) {
    throw new Error("kamski server file must default-export the result of defineServer()");
  }
  if (!isRecord(value)) {
    throw new TypeError("kamski server file must default-export the result of defineServer()");
  }
  for (const key of Object.keys(value)) {
    if (!KNOWN_FIELDS.includes(key)) {
      throw new Error(
        `kamski server declaration has an unknown field "${key}": known fields are ${KNOWN_FIELDS.join(", ")}`,
      );
    }
  }
  if (!isServerDeclaration<Ctx>(value)) {
    throw new TypeError("kamski server declaration must declare createCtx as a function");
  }
  if (value.hooks !== undefined) {
    if (!isRecord(value.hooks)) {
      throw new TypeError("kamski server declaration hooks must be an object");
    }
    for (const key of Object.keys(value.hooks)) {
      if (!HOOK_NAMES.includes(key)) {
        throw new Error(
          `kamski server declaration hooks has an unknown field "${key}": known fields are ${HOOK_NAMES.join(", ")}`,
        );
      }
      if (value.hooks[key] !== undefined && typeof value.hooks[key] !== "function") {
        throw new TypeError(`kamski server declaration hooks.${key} must be a function`);
      }
    }
  }
  if (value.pageCacheStore !== undefined) {
    assertPageCacheStoreDeclaration(value.pageCacheStore);
  }
  const health =
      value.health === undefined ? undefined : assertHealthDeclaration<Ctx>(value.health),
    lifecycle = value.lifecycle === undefined ? undefined : assertLifecycle(value.lifecycle);
  if (health !== undefined && lifecycle !== undefined && health.lifecycle !== lifecycle) {
    throw new Error(
      "kamski server declaration health and lifecycle must share one lifecycle: pass the same defineLifecycle() result to both",
    );
  }
  if (value.jobs !== undefined) {
    assertJobsDeclaration(value.jobs, "kamski server declaration jobs");
  }
  return value;
}
