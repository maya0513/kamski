import type {
  BindingShape,
  ClientEnv,
  BindingsDeclaration,
  EnvShape,
  DispatchHooks,
  EnvDeclaration,
  HealthDeclaration,
  JobsDeclaration,
  Lifecycle,
} from "@kamski-js/core";
import {
  assertHealthDeclaration,
  assertJobsDeclaration,
  assertLifecycle,
} from "@kamski-js/core/internal";
import type { PageCacheStoreDeclaration } from "@kamski-js/stores";
import { assertPageCacheStoreDeclaration } from "@kamski-js/stores/internal";
import { isRecord } from "./config-helpers.ts";

export type ServerRuntime = "build" | "dev" | "node" | "test" | "workers";

export type PlatformEnv<Ctx> = Ctx extends { env: infer Env } ? Env : Record<string, never>;
export type PlatformBindings<Ctx> = Ctx extends { bindings: infer Bindings }
  ? Bindings
  : Record<string, never>;

export interface ServerPlatform<Env = Record<string, unknown>, Bindings = Record<string, unknown>> {
  bindings: Bindings;
  clientEnv: Record<string, unknown>;
  env: Env;
  production: boolean;
  runtime: ServerRuntime;
  site: string | undefined;
}

export type ClientEnvOfDeclaration<Declaration> = Declaration extends {
  readonly __kamskiEnvShape?: infer Shape;
}
  ? Shape extends EnvShape
    ? ClientEnv<Shape>
    : Record<string, never>
  : Record<string, never>;

export type CtxOfDeclaration<Declaration> = Declaration extends {
  readonly __kamskiCtx?: infer Ctx;
}
  ? Ctx
  : { site: string | undefined };

export interface ServerContext {
  site: string | undefined;
}

export interface ServerDeclaration<
  Ctx = unknown,
  Shape extends EnvShape = EnvShape,
  Bindings extends BindingShape = BindingShape,
> {
  readonly __kamskiBindingsShape?: Bindings;
  readonly __kamskiCtx?: Ctx;
  readonly __kamskiEnvShape?: Shape;
  bindings?: BindingsDeclaration<Bindings> | undefined;
  createCtx(
    platform: ServerPlatform<PlatformEnv<Ctx>, PlatformBindings<Ctx>>,
  ):
    | Omit<Ctx, "afterBestEffort" | "bindings" | "env" | "fetch" | "jobQueue" | "log" | "span">
    | Promise<
        Omit<Ctx, "afterBestEffort" | "bindings" | "env" | "fetch" | "jobQueue" | "log" | "span">
      >;
  env?: EnvDeclaration<Shape> | undefined;
  health?: HealthDeclaration<Ctx> | undefined;
  hooks?: DispatchHooks<Ctx> | undefined;
  jobs?: JobsDeclaration<never> | undefined;
  lifecycle?: Lifecycle | undefined;
  pageCacheStore?:
    | PageCacheStoreDeclaration<ServerPlatform<PlatformEnv<Ctx>, PlatformBindings<Ctx>>>
    | undefined;
}

const KNOWN_FIELDS = [
  "bindings",
  "createCtx",
  "env",
  "health",
  "hooks",
  "jobs",
  "lifecycle",
  "pageCacheStore",
];
const HOOK_NAMES = ["onRequest", "onResponse", "onError", "onAfterError"];

export function defineServer<
  Ctx,
  Shape extends EnvShape = EnvShape,
  Bindings extends BindingShape = BindingShape,
>(declaration: ServerDeclaration<Ctx, Shape, Bindings>): ServerDeclaration<Ctx, Shape, Bindings> {
  return declaration;
}

function isServerDeclaration<Ctx>(
  value: Record<string, unknown>,
): value is Record<string, unknown> & ServerDeclaration<Ctx> {
  return typeof value.createCtx === "function";
}

function assertShapeDeclaration(value: unknown, field: string): void {
  if (!isRecord(value) || !isRecord(value.shape) || Object.keys(value.shape).length === 0) {
    throw new TypeError(
      `kamski server declaration ${field} must be a declaration with a non-empty shape`,
    );
  }
}

function assertHooksDeclaration(hooks: unknown): void {
  if (!isRecord(hooks)) {
    throw new TypeError("kamski server declaration hooks must be an object");
  }
  for (const key of Object.keys(hooks)) {
    if (!HOOK_NAMES.includes(key)) {
      throw new Error(
        `kamski server declaration hooks has an unknown field "${key}": known fields are ${HOOK_NAMES.join(", ")}`,
      );
    }
    if (hooks[key] !== undefined && typeof hooks[key] !== "function") {
      throw new TypeError(`kamski server declaration hooks.${key} must be a function`);
    }
  }
}

export function assertServerDeclaration<Ctx = unknown, Declaration = unknown>(
  value: Declaration,
): Declaration & ServerDeclaration<Ctx> {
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
  if (value.env !== undefined) {
    assertShapeDeclaration(value.env, "env");
  }
  if (value.bindings !== undefined) {
    assertShapeDeclaration(value.bindings, "bindings");
  }
  if (value.hooks !== undefined) {
    assertHooksDeclaration(value.hooks);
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
