import type { KamskiConfig } from "../config.ts";
export function routeTypesSource(args: { pages: { pattern: string }[] }): string {
  return [
    "// kamski build が生成するルート型。手で編集しない。",
    'declare module "*.md?raw" {',
    "  const source: string;",
    "  export default source;",
    "}",
    "",
    'declare module "@kamski-js/frontend/routes" {',
    `  export type RoutePath = ${unionOfPatterns(args.pages.map((page) => page.pattern))};`,
    "  export interface RouteParamsMap {",
    ...args.pages.map(
      (page) => `    ${JSON.stringify(page.pattern)}: ${paramsTypeFor(page.pattern)};`,
    ),
    "  }",
    "  export type RouteParams<P extends RoutePath> = RouteParamsMap[P];",
    "}",
    "",
  ].join("\n");
}

function unionOfPatterns(patterns: string[]): string {
  return patterns.length === 0
    ? "never"
    : patterns.map((pattern) => JSON.stringify(pattern)).join(" | ");
}

function paramsTypeFor(pattern: string): string {
  const names: string[] = [];
  for (const segment of pattern.split("/")) {
    if (segment.startsWith("[...") && segment.endsWith("]")) {
      names.push(segment.slice(4, -1));
    } else if (segment.startsWith("[") && segment.endsWith("]")) {
      names.push(segment.slice(1, -1));
    }
  }
  if (names.length === 0) {
    return "Record<string, never>";
  }
  return `{ ${names.map((name) => `${JSON.stringify(name)}: string`).join("; ")} }`;
}

export function workerEntrySource(args: {
  frameworkCloudflare: string;
  config: KamskiConfig;
  pages: string[];
  hasNotfound: boolean;
  hasError: boolean;
  entryModule?: string;
  feedPaths?: string[] | undefined;
}): string {
  return [
    "// kamski build が生成する Cloudflare Workers エントリ。型検査は利用者プロジェクト側で行う。",
    `import { createWorker } from ${JSON.stringify(args.frameworkCloudflare)};`,
    `import * as entry from ${JSON.stringify(args.entryModule ?? "../server/entry-server.js")};`,
    "export default createWorker({",
    `  config: ${JSON.stringify(args.config)},`,
    "  entry,",
    `  feedPaths: ${JSON.stringify(args.feedPaths ?? [])},`,
    `  hasError: ${args.hasError},`,
    `  hasNotfound: ${args.hasNotfound},`,
    `  pages: ${JSON.stringify(args.pages)},`,
    "});",
    "",
  ].join("\n");
}

export function serverEntryTypesSource(frameworkInternal: string): string {
  return [
    "// kamski build が生成するサーバエントリの型宣言。手で編集しない。",
    `import type { RuntimeEntry, ServerEntryModule } from ${JSON.stringify(frameworkInternal)};`,
    "",
    'export const bindEnv: NonNullable<ServerEntryModule["bindEnv"]>;',
    'export const endpointList: ServerEntryModule["endpointList"];',
    'export const enumerateStaticPaths: ServerEntryModule["enumerateStaticPaths"];',
    'export const executeBackend: ServerEntryModule["executeBackend"];',
    'export const features: ServerEntryModule["features"];',
    'export const getCtx: NonNullable<RuntimeEntry["getCtx"]>;',
    'export const hooks: ServerEntryModule["hooks"];',
    "export function invalidatePageCache(tags: string[]): Promise<void>;",
    'export const middleware: ServerEntryModule["middleware"];',
    'export const openApiDocument: ServerEntryModule["openApiDocument"];',
    'export const pageModes: ServerEntryModule["pageModes"];',
    'export const renderAll: ServerEntryModule["renderAll"];',
    'export const renderFeeds: ServerEntryModule["renderFeeds"];',
    'export const renderRoute: ServerEntryModule["renderRoute"];',
    'export const renderRuntimeRoute: ServerEntryModule["renderRuntimeRoute"];',
    "",
  ].join("\n");
}

export function clientEntrySibling(frameworkClient: string, name: string): string {
  const dot = frameworkClient.lastIndexOf(".");
  return `${frameworkClient.slice(0, dot - "client".length)}${name}${frameworkClient.slice(dot)}`;
}

export function loaderEntrySource(
  frameworkClient: string,
  options?: { navigation?: boolean },
): string {
  const islandsEntry = clientEntrySibling(frameworkClient, "islands"),
    lines = [
      "// kamski build が生成する loader エントリ。型検査は利用者プロジェクト側で行う。",
      `import { mountIslands } from ${JSON.stringify(islandsEntry)};`,
    ];
  if (options?.navigation === true) {
    const navigationEntry = clientEntrySibling(frameworkClient, "navigation");
    lines.push(
      `import { installClientNavigation } from ${JSON.stringify(navigationEntry)};`,
      "installClientNavigation();",
    );
  }
  lines.push("await mountIslands();", "");
  return lines.join("\n");
}

export function islandEntrySource(islandAbsFile: string): string {
  return [
    "// kamski build が生成する island エントリ。型検査は利用者プロジェクト側で行う。",
    `import def from ${JSON.stringify(islandAbsFile)};`,
    "export default def.definition.component;",
    "",
  ].join("\n");
}

export function cloudflareConfigSource(args: {
  name: string;
  kvBindings?: string[] | undefined;
  d1Bindings?: string[] | undefined;
}): string {
  return [
    "// kamski build が生成する cf 用設定。手で編集しない。",
    'import { bindings, defineConfig } from "cf/config";',
    "",
    "export default defineConfig({",
    "\tworker: {",
    `\t\tname: ${JSON.stringify(args.name)},`,
    '\t\tcompatibilityDate: "2025-01-01",',
    '\t\tentrypoint: "worker.ts",',
    "\t\tassets: {",
    '\t\t\thtmlHandling: "none",',
    "\t\t\trunWorkerFirst: true,",
    "\t\t},",
    "\t\tenv: {",
    "\t\t\tASSETS: bindings.assets(),",
    ...(args.kvBindings ?? []).map((name) => `\t\t\t${name}: bindings.kv(),`),
    ...(args.d1Bindings ?? []).map((name) => `\t\t\t${name}: bindings.d1(),`),
    "\t\t},",
    "\t},",
    "});",
    "",
  ].join("\n");
}

export function wranglerConfigSource(args: { assetsDir: string }): string {
  return [
    "// kamski build が生成する wrangler 用設定。手で編集しない。",
    'import { defineWranglerConfig } from "wrangler/experimental-config";',
    "",
    "export default defineWranglerConfig({",
    `\tassetsDirectory: ${JSON.stringify(args.assetsDir)},`,
    "});",
    "",
  ].join("\n");
}

export function cloudflarePackageJsonSource(args: { name: string }): string {
  return `${JSON.stringify(
    {
      name: args.name,
      private: true,
      type: "module",
      devDependencies: {
        cf: "^1.1.0",
        wrangler: "^4.173.1",
      },
    },
    null,
    2,
  )}\n`;
}

export function ctxSource(hasServerFile: boolean): string[] {
  if (!hasServerFile) {
    return [
      "export type AppCtx = Record<string, unknown>;",
      "const sharedCtx: AppCtx = Object.freeze({});",
      "export function bindEnv(_env: unknown): void {",
      "  // サーバ設定ファイルがないアプリでは、env の受け手がいない。",
      "}",
      "async function ensureCtx(): Promise<AppCtx> {",
      "  return sharedCtx;",
      "}",
      "export async function getCtx(): Promise<AppCtx> {",
      "  return ensureCtx();",
      "}",
    ];
  }
  return [
    "export type AppCtx = Awaited<ReturnType<typeof appServer.createCtx>>;",
    'const createCtxFactory: unknown = Reflect.get(appServer, "createCtx");',
    'if (typeof createCtxFactory !== "function") {',
    '  throw new Error("kamski server file must export createCtx");',
    "}",
    "let workerEnv: unknown;",
    "let envBound = false;",
    "export function bindEnv(env: unknown): void {",
    "  if (!envBound) {",
    "    envBound = true;",
    "    workerEnv = env;",
    "  }",
    "}",
    "let ctxPromise: Promise<AppCtx> | null = null;",
    "function ensureCtx(): Promise<AppCtx> {",
    "  if (ctxPromise === null) {",
    "    ctxPromise = Promise.resolve()",
    "      .then(() => (createCtxFactory as (env: unknown) => unknown)(workerEnv))",
    "      .then((created) => Object.freeze(created) as AppCtx);",
    "  }",
    "  return ctxPromise;",
    "}",
    "export async function getCtx(): Promise<AppCtx> {",
    "  return ensureCtx();",
    "}",
  ];
}
