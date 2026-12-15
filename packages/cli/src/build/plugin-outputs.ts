import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { writeFileWithDirs, writeTrackedFile } from "@kamski-js/core/node";
import {
  resolveBuildPlugin,
  type KamskiConfig,
  type PluginBuildContext,
  type PluginDeclaration,
  type PluginModuleRef,
} from "@kamski-js/frontend/internal/build";
import type { FrameworkAlias } from "./framework-paths.ts";
import { buildServerBundle } from "./server-bundle.ts";

export type PublicPathname = (file: string) => string;

export interface PluginOutputFile {
  path: string;
  content: string;
  plugin: string;
}

export function pluginModuleSpecifier(root: string, module: string): string {
  return module.startsWith("./") ? join(root, module.slice(2)) : module;
}

export function hasBuildPlugins(config: KamskiConfig): boolean {
  return (config.plugins ?? []).some((plugin) => plugin.build !== undefined);
}

export function declaredPluginModules(
  root: string,
  config: KamskiConfig,
): { paths: string[]; specifiers: string[] } {
  const paths: string[] = [],
    specifiers: string[] = [];
  for (const plugin of config.plugins ?? []) {
    for (const ref of [plugin.build, plugin.server]) {
      if (ref !== undefined) {
        (ref.module.startsWith("./") ? paths : specifiers).push(
          pluginModuleSpecifier(root, ref.module),
        );
      }
    }
  }
  return { paths, specifiers };
}

type BuildPluginDeclaration = PluginDeclaration & { build: PluginModuleRef };

function pluginBuildEntrySource(root: string, plugins: readonly BuildPluginDeclaration[]): string {
  const lines: string[] = [];
  for (const [index, plugin] of plugins.entries()) {
    const ref = plugin.build,
      specifier = pluginModuleSpecifier(root, ref.module),
      exportName = ref.export ?? "default";
    lines.push(
      exportName === "default"
        ? `import plugin${index} from ${JSON.stringify(specifier)};`
        : `import { ${exportName} as plugin${index} } from ${JSON.stringify(specifier)};`,
    );
  }
  lines.push(`export const plugins = [${plugins.map((_, index) => `plugin${index}`).join(", ")}];`);
  return `${lines.join("\n")}\n`;
}

function isPluginBuildModule(value: unknown): value is { plugins: unknown[] } {
  return (
    typeof value === "object" && value !== null && Array.isArray(Reflect.get(value, "plugins"))
  );
}

let pluginBuildLoads = 0;

async function loadBuildPlugins(args: {
  root: string;
  workDir: string;
  alias: FrameworkAlias[];
  plugins: readonly BuildPluginDeclaration[];
  cacheBust: string | undefined;
}): Promise<unknown[]> {
  const entry = join(args.workDir, "internal", "entry-plugin-build.ts"),
    outDir = join(args.workDir, "internal", "plugin-build");
  await writeFileWithDirs(entry, pluginBuildEntrySource(args.root, args.plugins));
  await buildServerBundle({ alias: args.alias, entry, outDir, root: args.root });
  pluginBuildLoads += 1;
  const url = pathToFileURL(join(outDir, "entry-plugin-build.js")).href,
    loaded: unknown = await import(`${url}?t=${args.cacheBust ?? pluginBuildLoads}`);
  if (!isPluginBuildModule(loaded)) {
    throw new Error("kamski plugin: the plugin build entry produced an invalid module");
  }
  return loaded.plugins;
}

async function produceOutput(
  pluginName: string,
  output: {
    path: string;
    content: string | ((context: PluginBuildContext) => string | Promise<string>);
  },
  context: PluginBuildContext,
): Promise<unknown> {
  try {
    return typeof output.content === "string" ? output.content : await output.content(context);
  } catch (error) {
    throw new Error(
      `kamski plugin: plugin "${pluginName}" build output ${output.path} failed: ${String(error)}`,
      { cause: error },
    );
  }
}

export async function collectPluginOutputs(args: {
  root: string;
  workDir: string;
  alias: FrameworkAlias[];
  config: KamskiConfig;
  context: PluginBuildContext;
  reserved: ReadonlyMap<string, string>;
  cacheBust?: string | undefined;
}): Promise<PluginOutputFile[]> {
  const plugins = (args.config.plugins ?? []).filter(
    (plugin): plugin is BuildPluginDeclaration => plugin.build !== undefined,
  );
  if (plugins.length === 0) {
    return [];
  }
  const loaded = await loadBuildPlugins({
    alias: args.alias,
    cacheBust: args.cacheBust,
    plugins,
    root: args.root,
    workDir: args.workDir,
  });
  const outputs: PluginOutputFile[] = [],
    claimed = new Map<string, string>();
  for (const [index, plugin] of plugins.entries()) {
    const contribution = await resolveBuildPlugin(plugin.name, loaded[index], plugin.build.options);
    for (const output of contribution.outputs) {
      const reservedBy = args.reserved.get(output.path);
      if (reservedBy !== undefined) {
        throw new Error(
          `kamski plugin: plugin "${plugin.name}" build output ${output.path} conflicts with ${reservedBy}: declare the output on a free path`,
        );
      }
      const claimedBy = claimed.get(output.path);
      if (claimedBy !== undefined) {
        throw new Error(
          `kamski plugin: plugin "${plugin.name}" build output ${output.path} conflicts with plugin "${claimedBy}": declare the output on a free path`,
        );
      }
      claimed.set(output.path, plugin.name);
      const content: unknown = await produceOutput(plugin.name, output, args.context);
      if (typeof content !== "string") {
        throw new TypeError(
          `kamski plugin: plugin "${plugin.name}" build output ${output.path} content must be a string`,
        );
      }
      outputs.push({ content, path: output.path, plugin: plugin.name });
    }
  }
  return outputs;
}

export function pluginReservedPaths(args: {
  pages: readonly string[];
  feeds: readonly string[];
  endpoints: readonly { method: string; path: string }[];
  healthPaths: readonly string[];
  publicFiles: readonly string[];
  publicPathname: PublicPathname;
  site: string | undefined;
  openapiFile: string | undefined;
  writtenPaths: readonly string[];
}): Map<string, string> {
  const reserved = new Map<string, string>(),
    claim = (path: string, owner: string): void => {
      if (!reserved.has(path)) {
        reserved.set(path, owner);
      }
    };
  for (const page of args.pages) {
    claim(page, `the page ${page}`);
  }
  for (const feed of args.feeds) {
    claim(feed, `the feed ${feed}`);
  }
  for (const endpoint of args.endpoints) {
    claim(endpoint.path, `the endpoint ${endpoint.method} ${endpoint.path}`);
  }
  for (const path of args.healthPaths) {
    claim(path, `the health path ${path}`);
  }
  for (const file of args.publicFiles) {
    claim(args.publicPathname(file), `the public file ${file}`);
  }
  if (args.site !== undefined) {
    claim("/sitemap.xml", "the generated sitemap");
  }
  if (args.openapiFile !== undefined) {
    claim(`/${args.openapiFile}`, "the generated OpenAPI document");
  }
  for (const path of args.writtenPaths) {
    claim(path, `the generated file ${path}`);
  }
  return reserved;
}

export async function collectAppPluginOutputs(args: {
  root: string;
  workDir: string;
  alias: FrameworkAlias[];
  config: KamskiConfig;
  pages: readonly string[];
  reservedPages: readonly string[];
  feeds: readonly string[];
  endpoints: readonly { method: string; path: string }[];
  health: { livenessPath: string; readinessPath: string } | null | undefined;
  publicFiles: readonly string[];
  publicPathname: PublicPathname;
  writtenPaths: readonly string[];
  cacheBust?: string | undefined;
}): Promise<PluginOutputFile[]> {
  const outputs = await collectPluginOutputs({
    alias: args.alias,
    cacheBust: args.cacheBust,
    config: args.config,
    context: {
      endpoints: args.endpoints,
      feeds: args.feeds,
      lang: args.config.lang,
      pages: [...new Set(args.pages)]
        .filter(
          (path) =>
            path !== "/404" && path !== "/500" && !path.endsWith("/404") && !path.endsWith("/500"),
        )
        .toSorted(),
      ...(args.config.site === undefined ? {} : { site: args.config.site }),
      title: args.config.title,
    },
    reserved: pluginReservedPaths({
      endpoints: args.endpoints,
      feeds: args.feeds,
      healthPaths:
        args.health === undefined || args.health === null
          ? []
          : [args.health.livenessPath, args.health.readinessPath],
      openapiFile:
        args.config.openapi === undefined
          ? undefined
          : (args.config.openapi.file ?? "openapi.json"),
      pages: args.reservedPages,
      publicFiles: args.publicFiles,
      publicPathname: args.publicPathname,
      site: args.config.site,
      writtenPaths: args.writtenPaths,
    }),
    root: args.root,
    workDir: args.workDir,
  });
  return outputs;
}

export async function writeAppPluginOutputs(
  args: Parameters<typeof collectAppPluginOutputs>[0] & { outDir: string; written: string[] },
): Promise<string[]> {
  const outputs = await collectAppPluginOutputs(args);
  for (const output of outputs) {
    await writeTrackedFile({
      content: output.content,
      root: args.root,
      target: join(args.outDir, output.path.slice(1)),
      written: args.written,
    });
  }
  return outputs.map((output) => output.path);
}
