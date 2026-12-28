import type { DispatchHooks } from "@kamski-js/core";
import { isRecord } from "./config-helpers.ts";
import type { PluginPrepareContribution } from "./plugin-prepare.ts";
import type { Middleware } from "./routing/middleware.ts";

export type PluginOptions =
  | boolean
  | null
  | number
  | string
  | readonly PluginOptions[]
  | { readonly [key: string]: PluginOptions };

export interface PluginVitePlugin {
  name: string;
  [key: string]: unknown;
}

export type PluginViteContribution = PluginVitePlugin | readonly PluginVitePlugin[];

export type PluginVitePluginFactory<Options = PluginOptions> = (
  options: Options,
) => PluginViteContribution | Promise<PluginViteContribution>;

export interface PluginBuildContext {
  endpoints: readonly { method: string; path: string }[];
  feeds: readonly string[];
  lang: string;
  pages: readonly string[];
  site?: string | undefined;
  title: string;
}

export interface PluginBuildOutput {
  content: string | ((context: PluginBuildContext) => string | Promise<string>);
  path: string;
}

export interface PluginBuildContribution {
  outputs: readonly PluginBuildOutput[];
}

export type PluginBuildPlugin<Options = PluginOptions> =
  | PluginBuildContribution
  | ((options: Options) => PluginBuildContribution | Promise<PluginBuildContribution>);

export interface PluginServerContribution<Ctx = unknown> {
  hooks?: DispatchHooks<Ctx> | undefined;
  middleware?: Middleware | undefined;
}

export type PluginServerPlugin<Options = PluginOptions, Ctx = unknown> =
  | PluginServerContribution<Ctx>
  | ((options: Options) => PluginServerContribution<Ctx>);

export interface PluginPrepareContext {
  root: string;
}

export type { PluginPrepareContribution } from "./plugin-prepare.ts";

export type PluginPreparePlugin<Options = PluginOptions> =
  | PluginPrepareContribution
  | ((options: Options) => PluginPrepareContribution | Promise<PluginPrepareContribution>);

export interface PluginModuleRef {
  export?: string | undefined;
  module: string;
  options?: PluginOptions | undefined;
}

export interface PluginDeclaration {
  build?: PluginModuleRef | undefined;
  name: string;
  prepare?: PluginModuleRef | undefined;
  server?: PluginModuleRef | undefined;
  vite?: PluginModuleRef | undefined;
}

const REALMS = ["build", "server", "vite", "prepare"] as const;
const PLUGIN_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u;
const PACKAGE_SPECIFIER =
  /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/u;
const EXPORT_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/u;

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

function validateJsonOptions(value: unknown, seen: Set<object>, where: string): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError(`${where} options numbers must be finite JSON numbers`);
    }
    return;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      throw new Error(`${where} options cycles are not JSON values`);
    }
    seen.add(value);
    for (const item of value) {
      validateJsonOptions(item, seen, where);
    }
    seen.delete(value);
    return;
  }
  if (isRecord(value)) {
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new Error(`${where} options must be JSON values: plain objects only`);
    }
    if (seen.has(value)) {
      throw new Error(`${where} options cycles are not JSON values`);
    }
    seen.add(value);
    for (const item of Object.values(value)) {
      validateJsonOptions(item, seen, where);
    }
    seen.delete(value);
    return;
  }
  throw new Error(`${where} options must be a JSON value`);
}

function validateModuleRef(args: {
  forbiddenDirs: readonly string[];
  pluginName: string;
  realm: string;
  value: unknown;
}): PluginModuleRef {
  const { forbiddenDirs, pluginName, realm, value } = args;
  const where = `plugin "${pluginName}" ${realm}`;
  if (!isRecord(value)) {
    throw new TypeError(`${where} must be an object naming a module`);
  }
  unknownField(value, ["module", "export", "options"], where);
  if (typeof value.module !== "string" || value.module === "") {
    throw new TypeError(`${where}.module must be a non-empty string`);
  }
  const { module } = value;
  if (module.startsWith("./")) {
    const rest = module.slice(2),
      segments = rest.split("/");
    if (
      rest === "" ||
      module.includes("\\") ||
      module.includes("?") ||
      module.includes("#") ||
      segments.some((segment) => segment === "" || segment === "." || segment === "..")
    ) {
      throw new Error(
        `${where}.module must be a relative path inside the app root such as "./lib/plugin.ts": ${module}`,
      );
    }
    for (const dir of forbiddenDirs) {
      if (rest === dir || rest.startsWith(`${dir}/`)) {
        throw new Error(`${where}.module must not be inside the "${dir}/" directory: ${module}`);
      }
    }
  } else if (!PACKAGE_SPECIFIER.test(module)) {
    throw new Error(
      `${where}.module must be a package specifier such as "@acme/plugin" or a relative path inside the app root: ${module}`,
    );
  }
  const ref: PluginModuleRef = { module };
  if (value.export !== undefined) {
    if (typeof value.export !== "string" || !EXPORT_NAME.test(value.export)) {
      throw new TypeError(`${where}.export must be an export name`);
    }
    ref.export = value.export;
  }
  if (value.options !== undefined) {
    validateJsonOptions(value.options, new Set(), where);
    ref.options = value.options as PluginOptions;
  }
  return ref;
}

export function validatePluginDeclaration(
  value: unknown,
  forbiddenDirs: readonly string[] = [],
): PluginDeclaration {
  if (!isRecord(value)) {
    throw new TypeError("a plugin declaration must be an object");
  }
  unknownField(value, ["name", ...REALMS], "a plugin declaration");
  if (typeof value.name !== "string" || !PLUGIN_NAME.test(value.name)) {
    throw new TypeError(
      `a plugin name must be a lowercase slug such as "robots" or "@acme/robots": ${String(value.name)}`,
    );
  }
  const declaration: PluginDeclaration = { name: value.name };
  let realms = 0;
  for (const realm of REALMS) {
    if (value[realm] !== undefined) {
      declaration[realm] = validateModuleRef({
        forbiddenDirs,
        pluginName: value.name,
        realm,
        value: value[realm],
      });
      realms += 1;
    }
  }
  if (realms === 0) {
    throw new Error(
      `plugin "${value.name}" declares neither a build module, a server module, a vite module, nor a prepare module`,
    );
  }
  return declaration;
}

export function definePlugin(declaration: PluginDeclaration): PluginDeclaration {
  return validatePluginDeclaration(declaration);
}

export function validatePlugins(
  value: unknown,
  forbiddenDirs: readonly string[],
): PluginDeclaration[] {
  if (!Array.isArray(value)) {
    throw new TypeError("plugins must be an array");
  }
  if (value.length > 64) {
    throw new Error(`plugins must declare at most 64 plugins: ${value.length}`);
  }
  const plugins: PluginDeclaration[] = [],
    names = new Set<string>();
  for (const entry of value) {
    const plugin = validatePluginDeclaration(entry, forbiddenDirs);
    if (names.has(plugin.name)) {
      throw new Error(`plugins declares "${plugin.name}" twice`);
    }
    names.add(plugin.name);
    plugins.push(plugin);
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
