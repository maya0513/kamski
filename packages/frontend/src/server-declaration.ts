import type { DispatchHooks } from "@kamski-js/core";
import { isRecord } from "@kamski-js/core/internal";
import {
  assertPageCacheStoreDeclaration,
  type PageCacheStoreDeclaration,
} from "./routing/page-cache.ts";

export interface ServerDeclaration<Ctx = Record<string, unknown>> {
  createCtx(env?: unknown): Ctx | Promise<Ctx>;
  hooks?: DispatchHooks<Ctx>;
  pageCacheStore?: PageCacheStoreDeclaration;
}

export function defineServer<Ctx>(declaration: ServerDeclaration<Ctx>): ServerDeclaration<Ctx> {
  return declaration;
}

function isServerDeclaration(
  value: Record<string, unknown>,
): value is ServerDeclaration & Record<string, unknown> {
  return typeof value.createCtx === "function";
}

export function assertServerDeclaration(value: unknown): ServerDeclaration {
  if (!isRecord(value)) {
    throw new TypeError(
      "kamski server file must default-export the result of defineServer({ createCtx, ... })",
    );
  }
  for (const key of Object.keys(value)) {
    if (key !== "createCtx" && key !== "hooks" && key !== "pageCacheStore") {
      throw new Error(`kamski server declaration has an unknown field "${key}"`);
    }
  }
  if (value.hooks !== undefined) {
    if (!isRecord(value.hooks)) {
      throw new Error("kamski server declaration hooks must be an object");
    }
    for (const key of Object.keys(value.hooks)) {
      if (key !== "onRequest" && key !== "onResponse" && key !== "onError") {
        throw new Error(`kamski server declaration hooks has an unknown field "${key}"`);
      }
      if (value.hooks[key] !== undefined && typeof value.hooks[key] !== "function") {
        throw new Error(`kamski server declaration hooks.${key} must be a function`);
      }
    }
  }
  if (value.pageCacheStore !== undefined) {
    assertPageCacheStoreDeclaration(value.pageCacheStore);
  }
  if (!isServerDeclaration(value)) {
    throw new TypeError("kamski server declaration must declare createCtx as a function");
  }
  return value;
}
