import { stat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { errorMessage } from "@kamski-js/core/internal";
import { writeFileWithDirs } from "@kamski-js/core/node";
import {
  matchPrepareInput,
  resolvePreparePlugin,
  type KamskiConfig,
  type PluginDeclaration,
  type PluginModuleRef,
  type PluginPrepareContribution,
} from "@kamski-js/frontend/internal/build";
import type { FrameworkAlias } from "./framework-paths.ts";
import { pluginModuleSpecifier } from "./plugin-outputs.ts";
import { quotedPath } from "./posix-path.ts";
import { buildServerBundle } from "./server-bundle.ts";

export interface PreparePluginInfo {
  name: string;
  inputs: readonly string[];
  outputs: readonly string[];
}

type PreparePluginDeclaration = PluginDeclaration & { prepare: PluginModuleRef };

export function preparePluginDeclarations(config: KamskiConfig): PreparePluginDeclaration[] {
  return (config.plugins ?? []).filter(
    (plugin): plugin is PreparePluginDeclaration => plugin.prepare !== undefined,
  );
}

function preparePluginEntrySource(
  root: string,
  plugins: readonly PreparePluginDeclaration[],
): string {
  const lines: string[] = [];
  for (const [index, plugin] of plugins.entries()) {
    const specifier = pluginModuleSpecifier(root, plugin.prepare.module),
      exportName = plugin.prepare.export ?? "default";
    lines.push(
      exportName === "default"
        ? `import plugin${index} from ${quotedPath(specifier)};`
        : `import { ${exportName} as plugin${index} } from ${quotedPath(specifier)};`,
    );
  }
  lines.push(`export const plugins = [${plugins.map((_, index) => `plugin${index}`).join(", ")}];`);
  return `${lines.join("\n")}\n`;
}

let preparePluginLoads = 0;

async function loadPreparePlugins(args: {
  root: string;
  workDir: string;
  alias: FrameworkAlias[];
  plugins: readonly PreparePluginDeclaration[];
}): Promise<unknown[]> {
  preparePluginLoads += 1;
  const entry = join(args.workDir, "internal", `entry-plugin-prepare-${preparePluginLoads}.ts`),
    outDir = join(args.workDir, "internal", `plugin-prepare-${preparePluginLoads}`);
  await writeFileWithDirs(entry, preparePluginEntrySource(args.root, args.plugins));
  await buildServerBundle({ alias: args.alias, entry, outDir, root: args.root });
  const url = pathToFileURL(join(outDir, `entry-plugin-prepare-${preparePluginLoads}.js`)).href,
    loaded: unknown = await import(`${url}?t=${preparePluginLoads}`);
  return (loaded as { plugins: unknown[] }).plugins;
}

async function missingOutputs(root: string, outputs: readonly string[]): Promise<string[]> {
  const missing: string[] = [];
  for (const output of outputs) {
    const info = await stat(join(root, output)).catch(() => null);
    if (info === null) {
      missing.push(output);
    }
  }
  return missing;
}

function inputsMatch(inputs: readonly string[], files: readonly string[]): boolean {
  return files.some((file) => inputs.some((glob) => matchPrepareInput(glob, file)));
}

interface ResolvedPreparePlugin {
  declaration: PreparePluginDeclaration;
  contribution: PluginPrepareContribution;
}

async function shouldGenerate(args: {
  root: string;
  plugin: ResolvedPreparePlugin;
  changedFiles: readonly string[] | null;
  generatedOutputs: readonly string[];
}): Promise<boolean> {
  const { declaration, contribution } = args.plugin;
  if (args.changedFiles === null) {
    return true;
  }
  const moduleFile = declaration.prepare.module.startsWith("./")
    ? declaration.prepare.module.slice(2)
    : null;
  if (
    args.changedFiles.includes("kamski.config.ts") ||
    (moduleFile !== null && args.changedFiles.includes(moduleFile)) ||
    inputsMatch(contribution.inputs, args.changedFiles) ||
    inputsMatch(contribution.inputs, args.generatedOutputs)
  ) {
    return true;
  }
  const missing = await missingOutputs(args.root, contribution.outputs);
  return missing.length > 0;
}

async function generateAndCheck(root: string, plugin: ResolvedPreparePlugin): Promise<void> {
  const { declaration, contribution } = plugin;
  try {
    await contribution.generate({ root });
  } catch (error) {
    throw new Error(
      `kamski plugin: plugin "${declaration.name}" prepare failed: ${errorMessage(error)}`,
      { cause: error },
    );
  }
  const missing = await missingOutputs(root, contribution.outputs);
  if (missing.length > 0) {
    throw new Error(
      `kamski plugin: plugin "${declaration.name}" prepare did not generate declared output ${missing.join(", ")}: generate must write every declared output`,
    );
  }
}

export async function runPreparePlugins(args: {
  root: string;
  workDir: string;
  alias: FrameworkAlias[];
  config: KamskiConfig;
  changedFiles: readonly string[] | null;
}): Promise<PreparePluginInfo[]> {
  const declarations = preparePluginDeclarations(args.config);
  if (declarations.length === 0) {
    return [];
  }
  const loaded = await loadPreparePlugins({
    alias: args.alias,
    plugins: declarations,
    root: args.root,
    workDir: args.workDir,
  });
  const plugins: ResolvedPreparePlugin[] = [];
  for (const [index, declaration] of declarations.entries()) {
    const contribution = await resolvePreparePlugin(
      declaration.name,
      loaded[index],
      declaration.prepare.options,
    );
    plugins.push({ contribution, declaration });
  }
  const claimed = new Map<string, string>();
  for (const { contribution, declaration } of plugins) {
    for (const output of contribution.outputs) {
      const claimedBy = claimed.get(output);
      if (claimedBy !== undefined) {
        throw new Error(
          `kamski plugin: plugin "${declaration.name}" prepare output ${output} conflicts with plugin "${claimedBy}": declare the output on a free path`,
        );
      }
      claimed.set(output, declaration.name);
    }
  }
  const generatedOutputs: string[] = [];
  for (const plugin of plugins) {
    const run = await shouldGenerate({
      changedFiles: args.changedFiles,
      generatedOutputs,
      plugin,
      root: args.root,
    });
    if (run) {
      await generateAndCheck(args.root, plugin);
      generatedOutputs.push(...plugin.contribution.outputs);
    }
  }
  return plugins.map(({ contribution, declaration }) => ({
    inputs: contribution.inputs,
    name: declaration.name,
    outputs: contribution.outputs,
  }));
}
