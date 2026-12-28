import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveBuildPlugin, type PluginDeclaration } from "@kamski-js/frontend/internal/build";
import type { ResolvedKamskiConfig } from "@kamski-js/frontend/internal";
import type { FrameworkAlias } from "./framework-paths.ts";
import { makeBuildBundle } from "./server-bundle.ts";
import { errorMessage, isRecord, toPosix } from "./shared.ts";

export function pluginModuleSpecifier(root: string, module: string): string {
  return module.startsWith("./") ? join(root, module.slice(2)) : module;
}

export function declaredPluginModules(
  root: string,
  config: ResolvedKamskiConfig,
): { paths: string[]; specifiers: string[] } {
  const paths: string[] = [];
  const specifiers: string[] = [];
  for (const plugin of config.plugins ?? []) {
    for (const realm of ["build", "server", "vite", "prepare"] as const) {
      const ref = plugin[realm];
      if (ref === undefined) {
        continue;
      }
      const specifier = pluginModuleSpecifier(root, ref.module);
      if (ref.module.startsWith("./")) {
        if (!paths.includes(specifier)) {
          paths.push(specifier);
        }
      } else if (!specifiers.includes(specifier)) {
        specifiers.push(specifier);
      }
    }
  }
  return { paths, specifiers };
}

export function hasBuildPlugins(config: ResolvedKamskiConfig): boolean {
  return (config.plugins ?? []).some((plugin) => plugin.build !== undefined);
}

export interface PluginOutput {
  content: string;
  path: string;
  plugin: string;
}

export interface PluginBuildContext {
  endpoints: { method: string; path: string }[];
  feeds: string[];
  lang: string;
  pages: string[];
  site: string | undefined;
  title: string;
}

let loadCounter = 0;

export async function loadPluginModule(args: {
  alias: FrameworkAlias[];
  cacheBust?: string | undefined;
  exportName: string | undefined;
  pluginName: string;
  realm: string;
  root: string;
  specifier: string;
  workDir: string;
}): Promise<unknown> {
  const isPath = args.specifier.startsWith("/");
  if (!isPath) {
    const entryDir = join(args.workDir, "internal", "plugin-load");
    await mkdir(entryDir, { recursive: true });
    loadCounter += 1;
    const entry = join(entryDir, `entry-${args.realm}-${loadCounter}.ts`);
    const exportName = args.exportName ?? "default";
    await writeFile(
      entry,
      exportName === "default"
        ? `import pluginModule from ${JSON.stringify(args.specifier)};\nexport default pluginModule;\n`
        : `import { ${exportName} as pluginModule } from ${JSON.stringify(args.specifier)};\nexport default pluginModule;\n`,
    );
    const outDir = join(entryDir, `out-${loadCounter}`);
    await makeBuildBundle({ alias: args.alias, root: args.root })(entry, outDir);
    const bundled = join(outDir, `entry-${args.realm}-${loadCounter}.js`);
    const module = (await import(
      `${pathToFileURL(bundled).href}?t=${Date.now()}-${Math.random()}-${loadCounter}`
    )) as Record<string, unknown>;
    return module.default;
  }
  const entryDir = join(args.workDir, "internal", "plugin-load");
  await mkdir(entryDir, { recursive: true });
  loadCounter += 1;
  const entry = join(entryDir, `entry-${args.realm}-${loadCounter}.ts`);
  const exportName = args.exportName ?? "default";
  await writeFile(
    entry,
    exportName === "default"
      ? `import pluginModule from ${JSON.stringify(toPosix(args.specifier))};\nexport default pluginModule;\n`
      : `import { ${exportName} as pluginModule } from ${JSON.stringify(toPosix(args.specifier))};\nexport default pluginModule;\n`,
  );
  const outDir = join(entryDir, `out-${loadCounter}`);
  await makeBuildBundle({ alias: args.alias, root: args.root })(entry, outDir);
  const bundled = join(outDir, `entry-${args.realm}-${loadCounter}.js`);
  const bust = args.cacheBust ?? `${Date.now()}-${Math.random()}-${loadCounter}`;
  const module = (await import(`${pathToFileURL(bundled).href}?t=${bust}`)) as Record<
    string,
    unknown
  >;
  return module.default;
}

export async function collectPluginOutputs(args: {
  alias: FrameworkAlias[];
  cacheBust?: string | undefined;
  config: ResolvedKamskiConfig;
  context: PluginBuildContext;
  reserved: ReadonlyMap<string, string>;
  root: string;
  workDir: string;
}): Promise<PluginOutput[]> {
  const outputs: PluginOutput[] = [];
  const seen = new Map<string, string>();
  for (const plugin of args.config.plugins ?? []) {
    if (plugin.build === undefined) {
      continue;
    }
    const exported = await loadPluginModule({
      alias: args.alias,
      cacheBust: args.cacheBust,
      exportName: plugin.build.export,
      pluginName: plugin.name,
      realm: "build",
      root: args.root,
      specifier: pluginModuleSpecifier(args.root, plugin.build.module),
      workDir: args.workDir,
    });
    const contribution = await resolveBuildPlugin(plugin.name, exported, plugin.build.options);
    for (const output of contribution.outputs) {
      const reserved = args.reserved.get(output.path);
      if (reserved !== undefined) {
        throw new Error(
          `plugin "${plugin.name}" build output ${output.path} conflicts with ${reserved}`,
        );
      }
      const previous = seen.get(output.path);
      if (previous !== undefined) {
        throw new Error(
          `plugin "${plugin.name}" build output ${output.path} conflicts with plugin "${previous}"`,
        );
      }
      seen.set(output.path, plugin.name);
      let content: unknown;
      try {
        content =
          typeof output.content === "function"
            ? await (output.content as (ctx: PluginBuildContext) => unknown)(args.context)
            : output.content;
      } catch (error) {
        throw new Error(
          `plugin "${plugin.name}" build output ${output.path} failed: ${errorMessage(error)}`,
          { cause: error },
        );
      }
      if (typeof content !== "string") {
        throw new TypeError(
          `plugin "${plugin.name}" build output ${output.path} content must be a string`,
        );
      }
      outputs.push({ content, path: output.path, plugin: plugin.name });
    }
  }
  return outputs;
}

export function pluginReservedPaths(args: {
  endpoints: readonly { method: string; path: string }[];
  feeds: readonly string[];
  healthPaths: readonly string[];
  openapiFile: string | undefined;
  pages: readonly string[];
  publicFiles: readonly string[];
  site: string | undefined;
  writtenPaths: readonly string[];
}): Map<string, string> {
  const reserved = new Map<string, string>();
  const add = (path: string, description: string): void => {
    if (!reserved.has(path)) {
      reserved.set(path, description);
    }
  };
  for (const page of args.pages) {
    add(page, `the page ${page}`);
  }
  for (const feed of args.feeds) {
    add(feed, `the feed ${feed}`);
  }
  for (const endpoint of args.endpoints) {
    add(endpoint.path, `the endpoint ${endpoint.method} ${endpoint.path}`);
  }
  for (const path of args.healthPaths) {
    add(path, `the health path ${path}`);
  }
  for (const file of args.publicFiles) {
    add(`/${file}`, `the public file ${file}`);
    if (file.endsWith("/index.html")) {
      add(`/${file.slice(0, -"/index.html".length)}`, `the public file ${file}`);
    }
    if (file === "index.html") {
      add("/", `the public file ${file}`);
    }
    if (file.endsWith(".html")) {
      add(`/${file.slice(0, -".html".length)}`, `the public file ${file}`);
    }
  }
  if (args.site !== undefined) {
    add("/sitemap.xml", "the generated sitemap");
  }
  if (args.openapiFile !== undefined) {
    add(`/${args.openapiFile}`, "the generated OpenAPI document");
  }
  for (const path of args.writtenPaths) {
    add(path, `the generated file ${path}`);
  }
  return reserved;
}

export async function collectAppPluginOutputs(args: {
  alias: FrameworkAlias[];
  cacheBust?: string | undefined;
  config: ResolvedKamskiConfig;
  endpoints: readonly { method: string; path: string }[];
  feeds: readonly string[];
  health: { livenessPath: string; readinessPath: string } | null;
  pages: readonly string[];
  publicFiles: readonly string[];
  reservedPages: readonly string[];
  root: string;
  workDir: string;
  writtenPaths: readonly string[];
}): Promise<PluginOutput[]> {
  const reserved = pluginReservedPaths({
    endpoints: args.endpoints,
    feeds: args.feeds,
    healthPaths: args.health === null ? [] : [args.health.livenessPath, args.health.readinessPath],
    openapiFile:
      args.config.openapi === undefined ? undefined : (args.config.openapi.file ?? "openapi.json"),
    pages: args.reservedPages,
    publicFiles: args.publicFiles,
    site: args.config.site,
    writtenPaths: args.writtenPaths,
  });
  return collectPluginOutputs({
    alias: args.alias,
    cacheBust: args.cacheBust,
    config: args.config,
    context: {
      endpoints: [...args.endpoints],
      feeds: [...args.feeds],
      lang: args.config.lang,
      pages: [...args.pages],
      site: args.config.site,
      title: args.config.title,
    },
    reserved,
    root: args.root,
    workDir: args.workDir,
  });
}

export async function writePluginOutputs(args: {
  outDir: string;
  outputs: readonly PluginOutput[];
  root: string;
  written: string[];
}): Promise<string[]> {
  const paths: string[] = [];
  for (const output of args.outputs) {
    const target = join(args.outDir, output.path.slice(1));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, output.content);
    const recorded = toPosix(relative(args.root, target));
    if (!args.written.includes(recorded)) {
      args.written.push(recorded);
    }
    paths.push(output.path);
  }
  return paths;
}

export function pluginServerDescriptors(
  root: string,
  config: ResolvedKamskiConfig,
): { exportName: string; name: string; optionsJson: string | null; specifier: string }[] {
  const descriptors = [];
  for (const plugin of config.plugins ?? []) {
    if (plugin.server === undefined) {
      continue;
    }
    descriptors.push({
      exportName: plugin.server.export ?? "default",
      name: plugin.name,
      optionsJson:
        plugin.server.options === undefined ? null : JSON.stringify(plugin.server.options),
      specifier: pluginModuleSpecifier(root, plugin.server.module),
    });
  }
  return descriptors;
}

export function isPluginDeclaration(value: unknown): value is PluginDeclaration {
  return isRecord(value) && typeof value.name === "string";
}

export function pluginModuleExists(root: string, module: string): boolean {
  return module.startsWith("./") ? existsSync(join(root, module.slice(2))) : true;
}
