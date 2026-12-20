import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Plugin } from "vite";
import {
  resolveVitePlugin,
  type KamskiConfig,
  type PluginDeclaration,
  type PluginModuleRef,
} from "@kamski-js/frontend/internal/build";
import { isRecord } from "@kamski-js/core/internal";
import { writeFileWithDirs } from "@kamski-js/core/node";
import type { FrameworkAlias } from "./framework-paths.ts";
import { pluginModuleSpecifier } from "./plugin-outputs.ts";
import { quotedPath } from "./posix-path.ts";
import { buildServerBundle } from "./server-bundle.ts";

type VitePluginDeclaration = PluginDeclaration & { vite: PluginModuleRef };

export function vitePluginDeclarations(config: KamskiConfig): VitePluginDeclaration[] {
  return (config.plugins ?? []).filter(
    (plugin): plugin is VitePluginDeclaration => plugin.vite !== undefined,
  );
}

export function vitePluginDeclarationKey(config: KamskiConfig): string {
  return JSON.stringify(vitePluginDeclarations(config));
}

function vitePluginEntrySource(root: string, plugins: readonly VitePluginDeclaration[]): string {
  const lines: string[] = [];
  for (const [index, plugin] of plugins.entries()) {
    const specifier = pluginModuleSpecifier(root, plugin.vite.module),
      exportName = plugin.vite.export ?? "default";
    lines.push(
      exportName === "default"
        ? `import plugin${index} from ${quotedPath(specifier)};`
        : `import { ${exportName} as plugin${index} } from ${quotedPath(specifier)};`,
    );
  }
  lines.push(
    `export const plugins = [${plugins
      .map((plugin, index) => `{ name: ${JSON.stringify(plugin.name)}, value: plugin${index} }`)
      .join(", ")}];`,
  );
  return `${lines.join("\n")}\n`;
}

let vitePluginLoads = 0;

export async function loadVitePlugins(args: {
  root: string;
  workDir: string;
  alias: FrameworkAlias[];
  config: KamskiConfig;
}): Promise<Plugin[]> {
  const declarations = vitePluginDeclarations(args.config);
  if (declarations.length === 0) {
    return [];
  }
  vitePluginLoads += 1;
  const entry = join(args.workDir, "internal", `entry-vite-plugins-${vitePluginLoads}.ts`),
    outDir = join(args.workDir, "internal", `vite-plugins-${vitePluginLoads}`);
  await writeFileWithDirs(entry, vitePluginEntrySource(args.root, declarations));
  await buildServerBundle({ alias: args.alias, entry, outDir, root: args.root });
  const url = pathToFileURL(join(outDir, `entry-vite-plugins-${vitePluginLoads}.js`)).href,
    loaded: unknown = await import(`${url}?t=${vitePluginLoads}`);
  if (!isRecord(loaded) || !Array.isArray(loaded.plugins)) {
    throw new Error("kamski plugin: the generated vite plugin entry did not provide plugins");
  }
  const resolved = await Promise.all(
    loaded.plugins.map(async (pluginEntry: unknown, index) => {
      const declaration = declarations[index];
      if (!isRecord(pluginEntry) || declaration === undefined) {
        throw new Error("kamski plugin: the generated vite plugin entry is malformed");
      }
      const plugins = await resolveVitePlugin(
        declaration.name,
        pluginEntry.value,
        declaration.vite.options,
      );
      return plugins;
    }),
  );
  return resolved.flat() as Plugin[];
}

export function vitePluginLoader(args: {
  root: string;
  workDir: string;
  alias: FrameworkAlias[];
  config: KamskiConfig;
}): () => Promise<Plugin[]> {
  return async (): Promise<Plugin[]> => {
    const plugins = await loadVitePlugins(args);
    return plugins;
  };
}

export function assertVitePluginDeclarationUnchanged(
  declaredKey: string | undefined,
  config: KamskiConfig,
): void {
  if (declaredKey !== undefined && declaredKey !== vitePluginDeclarationKey(config)) {
    throw new Error(
      "the vite plugin declaration in kamski.config.ts changed: restart `kamski dev` so the dev server loads the declared Vite plugins",
    );
  }
}
