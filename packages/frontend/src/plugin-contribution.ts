import type { DispatchHooks } from "@kamski-js/core";
import { errorMessage, isRecord } from "./config-helpers.ts";
import { applyMiddleware, type Middleware } from "./routing/middleware.ts";

export interface PluginBuildOutput {
  content: string | (() => string | Promise<string>);
  path: string;
}

export interface PluginBuildContribution {
  outputs: PluginBuildOutput[];
}

export interface PluginServerContribution {
  hooks?: DispatchHooks | undefined;
  middleware?: Middleware | undefined;
}

export type PluginBuildContext = Record<string, unknown>;

function unknownField(
  value: Record<string, unknown>,
  known: readonly string[],
  where: string,
): void {
  for (const key of Object.keys(value)) {
    if (!known.includes(key)) {
      throw new Error(
        `${where} has an unknown field "${key}": known fields are ${known.join(", ")}`,
      );
    }
  }
}

function validateBuildOutputPath(pluginName: string, path: unknown): string {
  const where = `plugin "${pluginName}" build output`;
  if (typeof path !== "string" || !path.startsWith("/") || path === "/") {
    throw new TypeError(`${where} path must be an absolute path such as "/robots.txt"`);
  }
  const segments = path.slice(1).split("/");
  if (
    path.includes("\\") ||
    path.includes("?") ||
    path.includes("#") ||
    segments.some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new Error(`${where} path must be a plain file path: ${path}`);
  }
  if (path === "/_headers" || path === "/_redirects") {
    throw new Error(`${where} path ${path} is reserved for the framework`);
  }
  if (path.startsWith("/assets/") || path.startsWith("/images/")) {
    throw new Error(`${where} path ${path} is inside a framework-owned directory`);
  }
  if (/\.html?$/iu.test(path)) {
    throw new Error(`${where} path ${path} is a page: pages are declared routes`);
  }
  return path;
}

function isBuildContent(value: unknown): value is PluginBuildOutput["content"] {
  return typeof value === "string" || typeof value === "function";
}

export function assertBuildPluginContribution(
  pluginName: string,
  value: unknown,
): PluginBuildContribution {
  const where = `plugin "${pluginName}" build contribution`;
  if (!isRecord(value)) {
    throw new TypeError(`${where} must be a build contribution object`);
  }
  unknownField(value, ["outputs"], where);
  if (!Array.isArray(value.outputs)) {
    throw new TypeError(`${where} must declare at least one output`);
  }
  if (value.outputs.length === 0) {
    throw new Error(`${where} must declare at least one output`);
  }
  const outputs: PluginBuildOutput[] = [],
    paths = new Set<string>();
  for (const output of value.outputs) {
    if (!isRecord(output)) {
      throw new TypeError(`${where} outputs must be objects with path and content`);
    }
    unknownField(output, ["path", "content"], `${where} output`);
    const path = validateBuildOutputPath(pluginName, output.path);
    if (!isBuildContent(output.content)) {
      throw new TypeError(`${where} output ${path} content must be a string or a function`);
    }
    if (paths.has(path)) {
      throw new Error(`plugin "${pluginName}" declares build output ${path} twice`);
    }
    paths.add(path);
    outputs.push({ content: output.content, path });
  }
  return { outputs };
}

function isMiddleware(value: unknown): value is Middleware {
  return typeof value === "function";
}

const HOOK_NAMES = ["onRequest", "onResponse", "onError"] as const;

export function assertServerPluginContribution(
  pluginName: string,
  value: unknown,
): PluginServerContribution {
  const where = `plugin "${pluginName}" server contribution`;
  if (!isRecord(value)) {
    throw new TypeError(`${where} must be a server contribution object`);
  }
  unknownField(value, ["middleware", "hooks"], where);
  const contribution: PluginServerContribution = {};
  if (value.middleware !== undefined) {
    if (!isMiddleware(value.middleware)) {
      throw new TypeError(`${where} middleware must be a function`);
    }
    contribution.middleware = value.middleware;
  }
  if (value.hooks !== undefined) {
    if (!isRecord(value.hooks)) {
      throw new TypeError(`${where} hooks must be an object`);
    }
    unknownField(value.hooks, HOOK_NAMES, `${where} hooks`);
    const hooks: DispatchHooks = {};
    for (const name of HOOK_NAMES) {
      const hook = value.hooks[name];
      if (hook !== undefined) {
        if (typeof hook !== "function") {
          throw new TypeError(`${where} hooks.${name} must be a function`);
        }
        Object.assign(hooks, { [name]: hook });
      } else if (Object.hasOwn(value.hooks, name)) {
        hooks[name] = undefined;
      }
    }
    contribution.hooks = hooks;
  }
  const hasHooks =
    contribution.hooks !== undefined &&
    HOOK_NAMES.some((name) => contribution.hooks?.[name] !== undefined);
  if (contribution.middleware === undefined && !hasHooks) {
    throw new Error(`${where} must declare middleware, hooks, or both`);
  }
  return contribution;
}

export async function resolveBuildPlugin(
  pluginName: string,
  exported: unknown,
  options: unknown,
): Promise<PluginBuildContribution> {
  let value = exported;
  if (typeof exported === "function") {
    try {
      value = await Reflect.apply(exported, undefined, [options]);
    } catch (error) {
      throw new Error(`plugin "${pluginName}" build module failed: ${errorMessage(error)}`, {
        cause: error,
      });
    }
  }
  return assertBuildPluginContribution(pluginName, value);
}

export function resolveServerPlugin(
  pluginName: string,
  exported: unknown,
  options: unknown,
): PluginServerContribution {
  let value = exported;
  if (typeof exported === "function") {
    try {
      value = Reflect.apply(exported, undefined, [options]);
    } catch (error) {
      throw new Error(`plugin "${pluginName}" server module failed: ${errorMessage(error)}`, {
        cause: error,
      });
    }
  }
  return assertServerPluginContribution(pluginName, value);
}

export interface VitePluginLike {
  name: string;
  [key: string]: unknown;
}

function isVitePluginLike(value: unknown): value is VitePluginLike {
  return isRecord(value) && typeof value.name === "string" && value.name !== "";
}

export async function resolveVitePlugin(
  pluginName: string,
  exported: unknown,
  options: unknown,
): Promise<VitePluginLike[]> {
  let value = exported;
  if (typeof exported === "function") {
    try {
      value = await Reflect.apply(exported, undefined, [options]);
    } catch (error) {
      throw new Error(`plugin "${pluginName}" vite module failed: ${errorMessage(error)}`, {
        cause: error,
      });
    }
  }
  const plugins = Array.isArray(value) ? value : [value];
  if (plugins.length === 0) {
    throw new Error(`plugin "${pluginName}" vite module must export at least one Vite plugin`);
  }
  for (const plugin of plugins) {
    if (!isVitePluginLike(plugin)) {
      throw new TypeError(
        `plugin "${pluginName}" vite module must export a Vite plugin object with a name`,
      );
    }
  }
  return plugins.filter((plugin) => isVitePluginLike(plugin));
}

export function composePluginHooks(
  pluginHooks: readonly (DispatchHooks | undefined)[],
  appHooks: DispatchHooks | null | undefined,
): DispatchHooks | null {
  const layers = [...pluginHooks, appHooks ?? undefined].filter(
    (hooks): hooks is DispatchHooks =>
      hooks !== undefined && HOOK_NAMES.some((name) => hooks[name] !== undefined),
  );
  if (layers.length === 0) {
    return null;
  }
  const composed: DispatchHooks = {};
  for (const name of HOOK_NAMES) {
    const fns = layers
      .map((hooks) => hooks[name])
      .filter((hook): hook is NonNullable<typeof hook> => hook !== undefined);
    if (fns.length > 0) {
      Object.assign(composed, {
        [name]: (...args: never[]): void => {
          for (const fn of fns) {
            Reflect.apply(fn, undefined, args);
          }
        },
      });
    }
  }
  return composed;
}

export function composePluginMiddleware(
  pluginMiddleware: readonly (Middleware | undefined)[],
  appMiddleware: Middleware | null | undefined,
): Middleware | null {
  const layers = [...pluginMiddleware, appMiddleware ?? undefined].filter(
    (middleware): middleware is Middleware => middleware !== undefined,
  );
  if (layers.length === 0) {
    return null;
  }
  return async (request, next) => {
    const run = async (index: number): Promise<Response> => {
      const layer = layers[index];
      if (layer === undefined) {
        const response = await next();
        return response;
      }
      const response = await applyMiddleware(layer, request, async () => {
        const downstream = await run(index + 1);
        return downstream;
      });
      return response;
    };
    const response = await run(0);
    return response;
  };
}
