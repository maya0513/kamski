import type { ClientRoute } from "@kamski-js/frontend/internal/build";
import type { GeneratedPageMessages } from "./i18n-messages.ts";
import { quotedPath } from "./posix-path.ts";

export function clientEntrySibling(frameworkClient: string, name: string): string {
  const dot = frameworkClient.lastIndexOf(".");
  return `${frameworkClient.slice(0, dot - "client".length)}${name}${frameworkClient.slice(dot)}`;
}

export interface LoaderEntryOptions {
  mountIslands?: boolean | undefined;
  routes?: readonly ClientRoute[] | undefined;
  lang?: string | undefined;
  title?: string | undefined;
  imageManifestFile?: string | undefined;
  i18n?:
    | { locales: readonly string[]; defaultLocale: string; prefixDefaultLocale: boolean }
    | undefined;
  pageMessages?: GeneratedPageMessages | undefined;
}

export function loaderEntrySource(frameworkClient: string, options?: LoaderEntryOptions): string {
  const mountIslands = options?.mountIslands !== false,
    lines = ["// kamski build が生成する loader エントリ。型検査は利用者プロジェクト側で行う。"];
  if (mountIslands) {
    const islandsEntry = clientEntrySibling(frameworkClient, "islands");
    lines.push(`import { mountIslands } from ${quotedPath(islandsEntry)};`);
  }
  if (options?.imageManifestFile !== undefined) {
    lines.push(`import { imageManifest } from ${quotedPath(options.imageManifestFile)};`);
  }
  if (options?.routes !== undefined) {
    const navigationEntry = clientEntrySibling(frameworkClient, "navigation");
    lines.push(
      `import { installClientNavigation } from ${quotedPath(navigationEntry)};`,
      `installClientNavigation({ routes: ${JSON.stringify(options.routes)}, lang: ${JSON.stringify(options.lang)}, title: ${JSON.stringify(options.title)}${options.i18n === undefined ? "" : `, i18n: ${JSON.stringify(options.i18n)}`}${options.pageMessages === undefined ? "" : `, pageMessages: ${JSON.stringify(options.pageMessages)}`}${options.imageManifestFile === undefined ? "" : ", imageManifest"} });`,
    );
  }
  if (mountIslands) {
    lines.push(
      options?.imageManifestFile === undefined
        ? "await mountIslands();"
        : "await mountIslands({ imageManifest });",
    );
  }
  lines.push("");
  return lines.join("\n");
}

export function pageEntrySource(
  pageAbsFile: string,
  layoutAbsFiles: readonly string[] = [],
): string {
  return [
    "// kamski build が生成するページエントリ。型検査は利用者プロジェクト側で行う。",
    `import * as mod from ${quotedPath(pageAbsFile)};`,
    ...layoutAbsFiles.map((file, i) => `import { layout as layout${i} } from ${quotedPath(file)};`),
    "export default mod.default;",
    "export const page = mod.page;",
    ...(layoutAbsFiles.length === 0
      ? []
      : [`export const layouts = [${layoutAbsFiles.map((_, i) => `layout${i}`).join(", ")}];`]),
    "",
  ].join("\n");
}

export function islandEntrySource(islandAbsFile: string): string {
  return [
    "// kamski build が生成する island エントリ。型検査は利用者プロジェクト側で行う。",
    `import def from ${quotedPath(islandAbsFile)};`,
    "export default def.definition.component;",
    "",
  ].join("\n");
}
