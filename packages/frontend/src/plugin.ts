import type { DispatchHooks } from "@kamski-js/core";
import { isRecord, unknownKeyOf } from "@kamski-js/core/internal";
import type { Middleware } from "./routing/middleware.ts";

export type PluginOptions =
  | null
  | boolean
  | number
  | string
  | readonly PluginOptions[]
  | { readonly [key: string]: PluginOptions };

export interface PluginModuleRef {
  module: string;
  export?: string | undefined;
  options?: PluginOptions | undefined;
}

export interface PluginDeclaration {
  name: string;
  build?: PluginModuleRef | undefined;
  prepare?: PluginModuleRef | undefined;
  server?: PluginModuleRef | undefined;
  vite?: PluginModuleRef | undefined;
}

export interface PluginVitePlugin {
  name: string;
  [key: string]: unknown;
}

export type PluginViteContribution = PluginVitePlugin | readonly PluginVitePlugin[];

export type PluginVitePluginFactory<Options = PluginOptions> = (
  options: Options,
) => PluginViteContribution | Promise<PluginViteContribution>;

export interface PluginBuildContext {
  title: string;
  lang: string;
  site?: string | undefined;
  pages: readonly string[];
  feeds: readonly string[];
  endpoints: readonly { method: string; path: string }[];
}

export interface PluginBuildOutput {
  path: string;
  content: string | ((context: PluginBuildContext) => string | Promise<string>);
}

export interface PluginBuildContribution {
  outputs: readonly PluginBuildOutput[];
}

export type PluginBuildPlugin<Options = PluginOptions> =
  | PluginBuildContribution
  | ((options: Options) => PluginBuildContribution | Promise<PluginBuildContribution>);

export interface PluginServerContribution<Ctx = unknown> {
  middleware?: Middleware | undefined;
  hooks?: DispatchHooks<Ctx> | undefined;
}

export type PluginServerPlugin<Options = PluginOptions, Ctx = unknown> =
  | PluginServerContribution<Ctx>
  | ((options: Options) => PluginServerContribution<Ctx>);

export interface PluginPrepareContext {
  root: string;
}

export interface PluginPrepareContribution {
  inputs: readonly string[];
  outputs: readonly string[];
  generate(context: PluginPrepareContext): void | Promise<void>;
}

export type PluginPreparePlugin<Options = PluginOptions> =
  | PluginPrepareContribution
  | ((options: Options) => PluginPrepareContribution | Promise<PluginPrepareContribution>);

const PLUGIN_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u;
const EXPORT_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/u;
const BARE_SPECIFIER =
  /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/u;
const MAX_PLUGINS = 64;

export function assertPluginKnownKeys(
  label: string,
  value: Record<string, unknown>,
  known: readonly string[],
): void {
  const key = unknownKeyOf(value, known);
  if (key !== undefined) {
    throw new Error(
      `kamski plugin: ${label} has an unknown field "${key}": known fields are ${known.join(", ")}`,
    );
  }
}

function validateOptions(label: string, value: unknown, seen: Set<object>): PluginOptions {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError(`kamski plugin: ${label} must be a JSON value: numbers must be finite`);
    }
    return value;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      throw new Error(`kamski plugin: ${label} must be a JSON value: cycles are not JSON`);
    }
    seen.add(value);
    const items = value.map((item, index) => validateOptions(`${label}[${index}]`, item, seen));
    seen.delete(value);
    return items;
  }
  if (isRecord(value)) {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError(`kamski plugin: ${label} must be a JSON value: plain objects only`);
    }
    if (seen.has(value)) {
      throw new Error(`kamski plugin: ${label} must be a JSON value: cycles are not JSON`);
    }
    seen.add(value);
    const entries: Record<string, PluginOptions> = Object.create(null) as Record<
      string,
      PluginOptions
    >;
    for (const [key, entry] of Object.entries(value)) {
      entries[key] = validateOptions(`${label}.${key}`, entry, seen);
    }
    seen.delete(value);
    return entries;
  }
  throw new TypeError(
    `kamski plugin: ${label} must be a JSON value (null, boolean, number, string, array, or plain object)`,
  );
}

function validateModule(label: string, value: unknown, reservedDirs: readonly string[]): string {
  if (typeof value !== "string") {
    throw new TypeError(`kamski plugin: ${label} must be a non-empty string`);
  }
  if (value.length === 0) {
    throw new Error(`kamski plugin: ${label} must be a non-empty string`);
  }
  if (value.startsWith("./")) {
    const relative = value.slice(2);
    if (
      relative.length === 0 ||
      relative.includes("\\") ||
      relative.includes("?") ||
      relative.includes("#") ||
      relative.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
    ) {
      throw new Error(
        `kamski plugin: ${label} must be a relative path inside the app root such as "./lib/plugin.ts": ${value}`,
      );
    }
    for (const dir of reservedDirs) {
      if (relative === dir || relative.startsWith(`${dir}/`)) {
        throw new Error(
          `kamski plugin: ${label} must not be inside the "${dir}/" directory, where the framework assigns meaning to file names: ${value}`,
        );
      }
    }
    return value;
  }
  if (!BARE_SPECIFIER.test(value)) {
    throw new Error(
      `kamski plugin: ${label} must be a relative path inside the app root such as "./lib/plugin.ts" or a package specifier such as "@acme/plugin/server": ${value}`,
    );
  }
  return value;
}

function validateModuleRef(
  label: string,
  value: unknown,
  reservedDirs: readonly string[],
): PluginModuleRef {
  if (!isRecord(value)) {
    throw new TypeError(`kamski plugin: ${label} must be an object naming a module`);
  }
  assertPluginKnownKeys(label, value, ["module", "export", "options"]);
  const ref: PluginModuleRef = {
    module: validateModule(`${label}.module`, value.module, reservedDirs),
  };
  if (value.export !== undefined) {
    if (typeof value.export !== "string") {
      throw new TypeError(
        `kamski plugin: ${label}.export must be an export name such as "default"`,
      );
    }
    if (!EXPORT_NAME.test(value.export)) {
      throw new Error(`kamski plugin: ${label}.export must be an export name such as "default"`);
    }
    ref.export = value.export;
  }
  if (value.options !== undefined) {
    ref.options = validateOptions(`${label}.options`, value.options, new Set());
  }
  return ref;
}

export function validatePluginDeclaration(
  value: unknown,
  reservedDirs: readonly string[] = [],
): PluginDeclaration {
  if (!isRecord(value)) {
    throw new TypeError("kamski plugin: a plugin declaration must be an object");
  }
  assertPluginKnownKeys("plugin declaration", value, [
    "name",
    "build",
    "prepare",
    "server",
    "vite",
  ]);
  if (typeof value.name !== "string") {
    throw new TypeError(
      `kamski plugin: name must be a lowercase slug such as "robots" or "@acme/robots"`,
    );
  }
  if (!PLUGIN_NAME.test(value.name)) {
    throw new Error(
      `kamski plugin: name must be a lowercase slug such as "robots" or "@acme/robots"`,
    );
  }
  if (
    value.build === undefined &&
    value.prepare === undefined &&
    value.server === undefined &&
    value.vite === undefined
  ) {
    throw new Error(
      `kamski plugin: plugin "${value.name}" declares neither a build module, a prepare module, a server module, nor a vite module: declare at least one realm, build, prepare, server, or vite`,
    );
  }
  const declaration: PluginDeclaration = { name: value.name };
  if (value.build !== undefined) {
    declaration.build = validateModuleRef(
      `plugin "${value.name}" build`,
      value.build,
      reservedDirs,
    );
  }
  if (value.prepare !== undefined) {
    declaration.prepare = validateModuleRef(
      `plugin "${value.name}" prepare`,
      value.prepare,
      reservedDirs,
    );
  }
  if (value.server !== undefined) {
    declaration.server = validateModuleRef(
      `plugin "${value.name}" server`,
      value.server,
      reservedDirs,
    );
  }
  if (value.vite !== undefined) {
    declaration.vite = validateModuleRef(`plugin "${value.name}" vite`, value.vite, reservedDirs);
  }
  return declaration;
}

export function definePlugin(declaration: PluginDeclaration): PluginDeclaration {
  return validatePluginDeclaration(declaration);
}

export function validatePlugins(
  value: unknown,
  reservedDirs: readonly string[],
): PluginDeclaration[] {
  if (!Array.isArray(value)) {
    throw new TypeError("kamski config: plugins must be an array of plugin declarations");
  }
  if (value.length > MAX_PLUGINS) {
    throw new Error(`kamski config: plugins must contain at most ${MAX_PLUGINS} entries`);
  }
  const plugins = value.map((entry) => validatePluginDeclaration(entry, reservedDirs)),
    seen = new Set<string>();
  for (const plugin of plugins) {
    if (seen.has(plugin.name)) {
      throw new Error(
        `kamski config: plugins declares "${plugin.name}" twice: plugin names are unique, so give each instance its own name`,
      );
    }
    seen.add(plugin.name);
  }
  return plugins;
}

export function defineBuildPlugin<Options = PluginOptions>(
  plugin: (options: Options) => PluginBuildContribution | Promise<PluginBuildContribution>,
): (options: Options) => PluginBuildContribution | Promise<PluginBuildContribution>;
export function defineBuildPlugin(plugin: PluginBuildContribution): PluginBuildContribution;
export function defineBuildPlugin<Options = PluginOptions>(
  plugin: PluginBuildPlugin<Options>,
): PluginBuildPlugin<Options> {
  return plugin;
}

export function defineServerPlugin<Options = PluginOptions, Ctx = unknown>(
  plugin: (options: Options) => PluginServerContribution<Ctx>,
): (options: Options) => PluginServerContribution<Ctx>;
export function defineServerPlugin<Ctx = unknown>(
  plugin: PluginServerContribution<Ctx>,
): PluginServerContribution<Ctx>;
export function defineServerPlugin<Options = PluginOptions, Ctx = unknown>(
  plugin: PluginServerPlugin<Options, Ctx>,
): PluginServerPlugin<Options, Ctx> {
  return plugin;
}

export function defineVitePlugin<Plugin>(plugin: Plugin): Plugin {
  return plugin;
}

export function definePreparePlugin<Options = PluginOptions>(
  plugin: (options: Options) => PluginPrepareContribution | Promise<PluginPrepareContribution>,
): (options: Options) => PluginPrepareContribution | Promise<PluginPrepareContribution>;
export function definePreparePlugin(plugin: PluginPrepareContribution): PluginPrepareContribution;
export function definePreparePlugin<Options = PluginOptions>(
  plugin: PluginPreparePlugin<Options>,
): PluginPreparePlugin<Options> {
  return plugin;
}
