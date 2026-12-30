import {
  bindingSummary,
  clientEnvValues,
  exposedEnvKeys,
  resolveBindings,
  resolveEnv,
  type BindingSummaryEntry,
} from "@kamski-js/core";
import { isRecord } from "./config-helpers.ts";
import type { ServerDeclaration, ServerPlatform, ServerRuntime } from "./server-declaration.ts";

export interface PlatformSource {
  bindings?: unknown;
  env?: unknown;
  production: boolean;
  runtime: ServerRuntime;
  site: string | undefined;
}

export interface PlatformSummary {
  bindings: BindingSummaryEntry[];
  clientEnvKeys: string[];
  envKeys: string[];
}

export function platformSummary(
  declaration: Pick<ServerDeclaration<never>, "bindings" | "env">,
): PlatformSummary {
  return {
    bindings: declaration.bindings === undefined ? [] : bindingSummary(declaration.bindings),
    clientEnvKeys: declaration.env === undefined ? [] : exposedEnvKeys(declaration.env),
    envKeys: declaration.env === undefined ? [] : Object.keys(declaration.env.shape),
  };
}

export function resolveServerPlatform(
  declaration: Pick<ServerDeclaration<never>, "bindings" | "env">,
  source: PlatformSource,
): ServerPlatform {
  const env =
    declaration.env === undefined
      ? {}
      : resolveEnv(declaration.env, source.env ?? {}, { production: source.production });
  const bindings =
    declaration.bindings === undefined
      ? {}
      : resolveBindings(declaration.bindings, source.bindings ?? source.env ?? {}, {
          required: source.runtime === "workers" || source.bindings !== undefined,
        });
  const clientEnv = declaration.env === undefined ? {} : clientEnvValues(declaration.env, env);
  return {
    bindings: { ...bindings },
    clientEnv: { ...clientEnv },
    env: { ...env },
    production: source.production,
    runtime: source.runtime,
    site: source.site,
  };
}

export function injectPlatformCtx(
  created: unknown,
  platform: ServerPlatform,
): Record<string, unknown> {
  if (!isRecord(created)) {
    throw new TypeError("createCtx must return an object");
  }
  for (const key of ["bindings", "env"]) {
    if (Object.hasOwn(created, key)) {
      throw new Error(
        `createCtx must not return ${key}: the framework injects the declared ${key} into ctx`,
      );
    }
  }
  return { ...created, bindings: platform.bindings, env: platform.env };
}
