import type { Plugin } from "vite";
import { resolveVitePlugin } from "@kamski-js/frontend/internal/build";
import type { ResolvedKamskiConfig } from "@kamski-js/frontend/internal";
import type { FrameworkAlias } from "./framework-paths.ts";
import { loadPluginModule, pluginModuleSpecifier } from "./plugin-outputs.ts";

export function vitePluginDeclarationKey(config: ResolvedKamskiConfig): string {
  const declarations = (config.plugins ?? [])
    .filter((plugin) => plugin.vite !== undefined)
    .map((plugin) => ({
      export: plugin.vite?.export ?? null,
      module: plugin.vite?.module,
      name: plugin.name,
      options: plugin.vite?.options ?? null,
    }));
  return JSON.stringify(declarations);
}

export async function loadVitePlugins(args: {
  alias: FrameworkAlias[];
  cacheBust?: string | undefined;
  config: ResolvedKamskiConfig;
  root: string;
  workDir: string;
}): Promise<Plugin[]> {
  const plugins: Plugin[] = [];
  for (const plugin of args.config.plugins ?? []) {
    if (plugin.vite === undefined) {
      continue;
    }
    const exported = await loadPluginModule({
      alias: args.alias,
      cacheBust: args.cacheBust,
      exportName: plugin.vite.export,
      pluginName: plugin.name,
      realm: "vite",
      root: args.root,
      specifier: pluginModuleSpecifier(args.root, plugin.vite.module),
      workDir: args.workDir,
    });
    const resolved = await resolveVitePlugin(plugin.name, exported, plugin.vite.options);
    plugins.push(...(resolved as Plugin[]));
  }
  return plugins;
}
