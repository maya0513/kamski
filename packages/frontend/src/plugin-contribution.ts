import { composeHooks, type DispatchHooks } from "@kamski-js/core";
import { errorMessage, hasHookCallbacks, isRecord } from "@kamski-js/core/internal";
import {
  assertPluginKnownKeys,
  type PluginBuildContribution,
  type PluginBuildOutput,
  type PluginOptions,
  type PluginServerContribution,
  type PluginVitePlugin,
} from "./plugin.ts";
import { applyMiddleware, type Middleware } from "./routing/middleware.ts";

function validateOutputPath(pluginName: string, value: unknown): string {
  const fail = (reason: string): Error =>
    new Error(`kamski plugin: plugin "${pluginName}" build output path ${reason}`);
  if (typeof value !== "string") {
    throw new TypeError(
      `kamski plugin: plugin "${pluginName}" build output path must be an absolute path such as "/robots.txt"`,
    );
  }
  if (!value.startsWith("/") || value === "/") {
    throw fail('must be an absolute path such as "/robots.txt"');
  }
  if (
    value.includes("\\") ||
    value.includes("?") ||
    value.includes("#") ||
    value.endsWith("/") ||
    value
      .split("/")
      .some(
        (segment, index) => index > 0 && (segment === "" || segment === "." || segment === ".."),
      )
  ) {
    throw fail("must be a plain file path without a query, fragment, or dot segments");
  }
  if (value === "/_headers" || value === "/_redirects") {
    throw fail("is reserved for the framework header and redirect rules");
  }
  if (value.startsWith("/assets/") || value.startsWith("/images/")) {
    throw fail("is inside a framework-owned directory");
  }
  if (/\.html?$/iu.test(value)) {
    throw fail("must not be an HTML file: pages are declared routes");
  }
  return value;
}

function isBuildOutputContent(value: unknown): value is PluginBuildOutput["content"] {
  return typeof value === "string" || typeof value === "function";
}

export function assertBuildPluginContribution(
  pluginName: string,
  value: unknown,
): PluginBuildContribution {
  if (!isRecord(value)) {
    throw new TypeError(
      `kamski plugin: plugin "${pluginName}" build module must export a build contribution object or a factory returning one`,
    );
  }
  assertPluginKnownKeys(`plugin "${pluginName}" build contribution`, value, ["outputs"]);
  if (!Array.isArray(value.outputs)) {
    throw new TypeError(
      `kamski plugin: plugin "${pluginName}" build contribution must declare at least one output`,
    );
  }
  if (value.outputs.length === 0) {
    throw new Error(
      `kamski plugin: plugin "${pluginName}" build contribution must declare at least one output`,
    );
  }
  const seen = new Set<string>(),
    outputs = value.outputs.map((output) => {
      if (!isRecord(output)) {
        throw new TypeError(
          `kamski plugin: plugin "${pluginName}" build outputs must be objects with path and content`,
        );
      }
      assertPluginKnownKeys(`plugin "${pluginName}" build output`, output, ["path", "content"]);
      const path = validateOutputPath(pluginName, output.path);
      if (seen.has(path)) {
        throw new Error(
          `kamski plugin: plugin "${pluginName}" declares build output ${path} twice`,
        );
      }
      seen.add(path);
      if (!isBuildOutputContent(output.content)) {
        throw new TypeError(
          `kamski plugin: plugin "${pluginName}" build output ${path} content must be a string or a function returning one`,
        );
      }
      return { content: output.content, path };
    });
  return { outputs };
}

type PluginFactory = (options: PluginOptions | undefined) => unknown;

function isPluginFactory(value: unknown): value is PluginFactory {
  return typeof value === "function";
}

export async function resolveBuildPlugin(
  pluginName: string,
  value: unknown,
  options: PluginOptions | undefined,
): Promise<PluginBuildContribution> {
  let contribution: unknown = value;
  if (isPluginFactory(value)) {
    try {
      contribution = await value(options);
    } catch (error) {
      throw new Error(
        `kamski plugin: plugin "${pluginName}" build module failed: ${errorMessage(error)}`,
        {
          cause: error,
        },
      );
    }
  }
  return assertBuildPluginContribution(pluginName, contribution);
}

function isMiddleware(value: unknown): value is Middleware {
  return typeof value === "function";
}

export function assertServerPluginContribution(
  pluginName: string,
  value: unknown,
): PluginServerContribution {
  if (!isRecord(value)) {
    throw new TypeError(
      `kamski plugin: plugin "${pluginName}" server module must export a server contribution object or a factory returning one`,
    );
  }
  assertPluginKnownKeys(`plugin "${pluginName}" server contribution`, value, [
    "middleware",
    "hooks",
  ]);
  const contribution: PluginServerContribution = {};
  if (value.middleware !== undefined) {
    if (!isMiddleware(value.middleware)) {
      throw new TypeError(
        `kamski plugin: plugin "${pluginName}" server middleware must be a function`,
      );
    }
    contribution.middleware = value.middleware;
  }
  if (value.hooks !== undefined) {
    if (!isRecord(value.hooks)) {
      throw new TypeError(`kamski plugin: plugin "${pluginName}" server hooks must be an object`);
    }
    assertPluginKnownKeys(`plugin "${pluginName}" server hooks`, value.hooks, [
      "onRequest",
      "onResponse",
      "onError",
    ]);
    for (const key of ["onRequest", "onResponse", "onError"] as const) {
      if (value.hooks[key] !== undefined && typeof value.hooks[key] !== "function") {
        throw new TypeError(
          `kamski plugin: plugin "${pluginName}" server hooks.${key} must be a function`,
        );
      }
    }
    contribution.hooks = value.hooks;
  }
  const hasHooks = contribution.hooks !== undefined && hasHookCallbacks(contribution.hooks);
  if (contribution.middleware === undefined && !hasHooks) {
    throw new Error(
      `kamski plugin: plugin "${pluginName}" server contribution must declare middleware, hooks, or both`,
    );
  }
  return contribution;
}

export function resolveServerPlugin(
  pluginName: string,
  value: unknown,
  options: PluginOptions | undefined,
): PluginServerContribution {
  let contribution: unknown = value;
  if (isPluginFactory(value)) {
    try {
      contribution = value(options);
    } catch (error) {
      throw new Error(
        `kamski plugin: plugin "${pluginName}" server module failed: ${errorMessage(error)}`,
        {
          cause: error,
        },
      );
    }
  }
  return assertServerPluginContribution(pluginName, contribution);
}

export function composePluginHooks<Ctx>(
  pluginHooks: readonly (DispatchHooks<Ctx> | undefined)[],
  appHooks: DispatchHooks<Ctx> | null,
): DispatchHooks<Ctx> | null {
  const present = [...pluginHooks, ...(appHooks === null ? [] : [appHooks])].filter(
    (hooks): hooks is DispatchHooks<Ctx> => hooks !== undefined && hasHookCallbacks(hooks),
  );
  return present.length === 0 ? null : composeHooks(...present);
}

export function composePluginMiddleware(
  pluginMiddleware: readonly (Middleware | undefined)[],
  appMiddleware: Middleware | null,
): Middleware | null {
  const chain = [...pluginMiddleware, ...(appMiddleware === null ? [] : [appMiddleware])].filter(
    (middleware): middleware is Middleware => middleware !== undefined,
  );
  if (chain.length === 0) {
    return null;
  }
  return async (request, next) => {
    const run = async (rest: readonly Middleware[]): Promise<Response> => {
      const [head, ...tail] = rest;
      if (head === undefined) {
        return next();
      }
      const response = await applyMiddleware(head, request, async () => {
        const inner = await run(tail);
        return inner;
      });
      return response;
    };
    const response = await run(chain);
    return response;
  };
}

function isVitePlugin(value: unknown): value is PluginVitePlugin {
  return isRecord(value) && typeof value.name === "string" && value.name.length > 0;
}

export async function resolveVitePlugin(
  pluginName: string,
  value: unknown,
  options: PluginOptions | undefined,
): Promise<PluginVitePlugin[]> {
  let contribution: unknown = value;
  if (isPluginFactory(value)) {
    try {
      contribution = await value(options);
    } catch (error) {
      throw new Error(
        `kamski plugin: plugin "${pluginName}" vite module failed: ${errorMessage(error)}`,
        {
          cause: error,
        },
      );
    }
  }
  const plugins = Array.isArray(contribution) ? contribution : [contribution];
  if (plugins.length === 0) {
    throw new Error(
      `kamski plugin: plugin "${pluginName}" vite module must provide at least one Vite plugin`,
    );
  }
  return plugins.map((plugin) => {
    if (!isVitePlugin(plugin)) {
      throw new TypeError(
        `kamski plugin: plugin "${pluginName}" vite module must export a Vite plugin object with a name, an array of them, or a factory returning one`,
      );
    }
    return plugin;
  });
}
