import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { matchPrepareInput, resolvePreparePlugin } from "@kamski-js/frontend/internal/build";
import type { ResolvedKamskiConfig } from "@kamski-js/frontend/internal";
import type { FrameworkAlias } from "./framework-paths.ts";
import { loadPluginModule, pluginModuleSpecifier } from "./plugin-outputs.ts";
import { errorMessage, toPosix } from "./shared.ts";

export interface PreparePluginInfo {
  inputs: string[];
  name: string;
  outputs: string[];
}

export async function runPreparePlugins(args: {
  alias: FrameworkAlias[];
  cacheBust?: string | undefined;
  changedFiles: readonly string[] | null;
  config: ResolvedKamskiConfig;
  root: string;
  workDir: string;
}): Promise<PreparePluginInfo[]> {
  const infos: PreparePluginInfo[] = [];
  const contributions: {
    generate(context: { root: string }): void | Promise<void>;
    info: PreparePluginInfo;
    moduleRel: string | null;
  }[] = [];
  for (const plugin of args.config.plugins ?? []) {
    if (plugin.prepare === undefined) {
      continue;
    }
    const specifier = pluginModuleSpecifier(args.root, plugin.prepare.module);
    const exported = await loadPluginModule({
      alias: args.alias,
      cacheBust: args.cacheBust,
      exportName: plugin.prepare.export,
      pluginName: plugin.name,
      realm: "prepare",
      root: args.root,
      specifier,
      workDir: args.workDir,
    });
    const contribution = await resolvePreparePlugin(plugin.name, exported, plugin.prepare.options);
    const info: PreparePluginInfo = {
      inputs: contribution.inputs,
      name: plugin.name,
      outputs: contribution.outputs,
    };
    infos.push(info);
    contributions.push({
      generate: async (context: { root: string }) => contribution.generate(context),
      info,
      moduleRel: plugin.prepare.module.startsWith("./")
        ? toPosix(relative(args.root, specifier))
        : null,
    });
  }
  const outputOwners = new Map<string, string>();
  for (const { info } of contributions) {
    for (const output of info.outputs) {
      const previous = outputOwners.get(output);
      if (previous !== undefined) {
        throw new Error(
          `plugin "${info.name}" prepare output ${output} conflicts with plugin "${previous}"`,
        );
      }
      outputOwners.set(output, info.name);
    }
  }
  const changed = args.changedFiles === null ? null : new Set(args.changedFiles.map(toPosix));
  const regeneratedOutputs = new Set<string>();
  for (const contribution of contributions) {
    const { info, moduleRel } = contribution;
    const missing = info.outputs.some((output) => !existsSync(join(args.root, output)));
    const inputChanged =
      changed !== null &&
      ([...changed].some((file) =>
        info.inputs.some((pattern) => matchPrepareInput(pattern, file)),
      ) ||
        [...regeneratedOutputs].some((file) =>
          info.inputs.some((pattern) => matchPrepareInput(pattern, file)),
        ));
    const declarationChanged =
      changed !== null &&
      (changed.has("kamski.config.ts") || (moduleRel !== null && changed.has(moduleRel)));
    if (changed !== null && !missing && !inputChanged && !declarationChanged) {
      continue;
    }
    try {
      await contribution.generate({ root: args.root });
    } catch (error) {
      throw new Error(`plugin "${info.name}" prepare failed: ${errorMessage(error)}`, {
        cause: error,
      });
    }
    const stillMissing = info.outputs.filter((output) => !existsSync(join(args.root, output)));
    if (stillMissing.length > 0) {
      throw new Error(
        `plugin "${info.name}" prepare did not generate declared output ${stillMissing.join(", ")}`,
      );
    }
    for (const output of info.outputs) {
      regeneratedOutputs.add(output);
    }
  }
  return infos;
}
