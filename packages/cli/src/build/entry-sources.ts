import type { KamskiConfig, StaticHeaderRule } from "@kamski-js/frontend/internal/build";
import { quotedPath } from "./posix-path.ts";

export {
  clientEntrySibling,
  islandEntrySource,
  loaderEntrySource,
  pageEntrySource,
  type LoaderEntryOptions,
} from "./client-entry-sources.ts";
export function routeTypesSource(args: {
  pages: { pattern: string }[];
  locales?: readonly string[] | undefined;
  defaultLocale?: string | undefined;
  prefixDefaultLocale?: boolean | undefined;
}): string {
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
    ...(args.locales === undefined
      ? []
      : [
          `  export type Locale = ${args.locales.map((locale) => JSON.stringify(locale)).join(" | ")};`,
          `  export type DefaultLocale = ${JSON.stringify(args.defaultLocale)};`,
          args.prefixDefaultLocale === true
            ? "  export type LocalizedRoutePath<P extends RoutePath = RoutePath> = `/${Locale}${P}`;"
            : "  export type LocalizedRoutePath<P extends RoutePath = RoutePath> = P | `/${Exclude<Locale, DefaultLocale>}${P}`;",
        ]),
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
  staticHeaderRules?: readonly StaticHeaderRule[] | undefined;
}): string {
  return [
    "// kamski build が生成する Cloudflare Workers エントリ。型検査は利用者プロジェクト側で行う。",
    `import { createWorker } from ${quotedPath(args.frameworkCloudflare)};`,
    `import * as entry from ${JSON.stringify(args.entryModule ?? "../server/entry-server.js")};`,
    "export default createWorker({",
    `  config: ${JSON.stringify(args.config)},`,
    "  entry,",
    `  feedPaths: ${JSON.stringify(args.feedPaths ?? [])},`,
    `  hasError: ${args.hasError},`,
    `  hasNotfound: ${args.hasNotfound},`,
    `  pages: ${JSON.stringify(args.pages)},`,
    ...(args.staticHeaderRules === undefined || args.staticHeaderRules.length === 0
      ? []
      : [`  staticHeaderRules: ${JSON.stringify(args.staticHeaderRules)},`]),
    "});",
    "",
  ].join("\n");
}

export function serverEntryTypesSource(frameworkInternal: string): string {
  return [
    "// kamski build が生成するサーバエントリの型宣言。手で編集しない。",
    `import type { RuntimeEntry, ServerEntryModule } from ${quotedPath(frameworkInternal)};`,
    "",
    'export const bindEnv: NonNullable<ServerEntryModule["bindEnv"]>;',
    'export const endpointList: ServerEntryModule["endpointList"];',
    'export const enumerateStaticPaths: ServerEntryModule["enumerateStaticPaths"];',
    'export const executeBackend: ServerEntryModule["executeBackend"]; export const executeSocket: ServerEntryModule["executeSocket"];',
    'export const features: ServerEntryModule["features"];',
    'export const getCtx: NonNullable<RuntimeEntry["getCtx"]>;',
    'export const health: Exclude<ServerEntryModule["health"], undefined>;',
    'export const hooks: ServerEntryModule["hooks"];',
    'export const lifecycle: Exclude<ServerEntryModule["lifecycle"], undefined>;',
    'export const islandTriggers: ServerEntryModule["islandTriggers"];',
    'export const jobs: Exclude<ServerEntryModule["jobs"], undefined>;',
    'export const layoutDeclarations: ServerEntryModule["layoutDeclarations"];',
    "export function invalidatePageCache(tags: string[]): Promise<void>;",
    'export const middleware: ServerEntryModule["middleware"];',
    'export const openApiDocument: ServerEntryModule["openApiDocument"];',
    'export const pageDeclarations: ServerEntryModule["pageDeclarations"];',
    'export const renderAll: ServerEntryModule["renderAll"];',
    'export const renderFeeds: ServerEntryModule["renderFeeds"];',
    'export const renderRoute: ServerEntryModule["renderRoute"];',
    'export const renderRuntimeRoute: ServerEntryModule["renderRuntimeRoute"];',
    "",
  ].join("\n");
}

export interface CloudflareWorkerDeclaration {
  assets: {
    binding: string;
    directory: string;
    htmlHandling: string;
    runWorkerFirst: boolean | string[];
  };
  compatibilityDate: string;
  d1Bindings: string[];
  entrypoint: string;
  kvBindings: string[];
  r2Bindings: string[];
  queueBindings: string[];
  crons: string[];
  name: string;
}

export function cloudflareWorkerDeclaration(args: {
  name: string;
  kvBindings?: string[] | undefined;
  d1Bindings?: string[] | undefined;
  r2Bindings?: string[] | undefined;
  queueBindings?: string[] | undefined;
  crons?: string[] | undefined;
}): CloudflareWorkerDeclaration {
  return {
    assets: {
      binding: "ASSETS",
      directory: "assets",
      htmlHandling: "none",
      runWorkerFirst: true,
    },
    compatibilityDate: "2025-01-01",
    d1Bindings: [...(args.d1Bindings ?? [])],
    entrypoint: "worker.ts",
    kvBindings: [...(args.kvBindings ?? [])],
    r2Bindings: [...(args.r2Bindings ?? [])],
    queueBindings: [...(args.queueBindings ?? [])],
    crons: [...(args.crons ?? [])],
    name: args.name,
  };
}

function queueNameFor(workerName: string, binding: string): string {
  return `${workerName}-${binding.toLowerCase().replaceAll("_", "-")}`;
}

export function cloudflareConfigSource(declaration: CloudflareWorkerDeclaration): string {
  return [
    "// kamski build が生成する cf 用設定。手で編集しない。",
    declaration.crons.length > 0 || declaration.queueBindings.length > 0
      ? 'import { bindings, defineConfig, triggers } from "cf/config";'
      : 'import { bindings, defineConfig } from "cf/config";',
    "",
    "export default defineConfig({",
    "\tworker: {",
    `\t\tname: ${JSON.stringify(declaration.name)},`,
    `\t\tcompatibilityDate: ${JSON.stringify(declaration.compatibilityDate)},`,
    `\t\tentrypoint: ${JSON.stringify(declaration.entrypoint)},`,
    "\t\tassets: {",
    `\t\t\thtmlHandling: ${JSON.stringify(declaration.assets.htmlHandling)},`,
    `\t\t\trunWorkerFirst: ${JSON.stringify(declaration.assets.runWorkerFirst)},`,
    "\t\t},",
    "\t\tenv: {",
    `\t\t\t${declaration.assets.binding}: bindings.assets(),`,
    ...declaration.kvBindings.map((name) => `\t\t\t${name}: bindings.kv(),`),
    ...declaration.d1Bindings.map((name) => `\t\t\t${name}: bindings.d1(),`),
    ...declaration.r2Bindings.map((name) => `\t\t\t${name}: bindings.r2(),`),
    ...declaration.queueBindings.map(
      (name) =>
        `\t\t\t${name}: bindings.queue({ name: ${JSON.stringify(queueNameFor(declaration.name, name))} }),`,
    ),
    "\t\t},",
    ...(declaration.crons.length === 0 && declaration.queueBindings.length === 0
      ? []
      : [
          "\t\ttriggers: [",
          ...declaration.crons.map(
            (cron) => `\t\t\ttriggers.scheduled({ schedule: ${JSON.stringify(cron)} }),`,
          ),
          ...declaration.queueBindings.map(
            (name) =>
              `\t\t\ttriggers.queue({ name: ${JSON.stringify(queueNameFor(declaration.name, name))} }),`,
          ),
          "\t\t],",
        ]),
    "\t},",
    "});",
    "",
  ].join("\n");
}

export function wranglerConfigSource(declaration: CloudflareWorkerDeclaration): string {
  return [
    "// kamski build が生成する wrangler 用設定。手で編集しない。",
    'import { defineWranglerConfig } from "wrangler/experimental-config";',
    "",
    "export default defineWranglerConfig({",
    `\tassetsDirectory: ${JSON.stringify(declaration.assets.directory)},`,
    "});",
    "",
  ].join("\n");
}

const WRANGLER_HTML_HANDLING = new Set([
  "auto-trailing-slash",
  "drop-trailing-slash",
  "force-trailing-slash",
  "none",
]);

function isInsideProjectPath(path: string): boolean {
  return path.length > 0 && !path.startsWith("/") && !path.split("/").includes("..");
}

function assertWranglerRepresentable(declaration: CloudflareWorkerDeclaration): void {
  const problems: string[] = [];
  if (
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(declaration.name) ||
    declaration.name.length > 63
  ) {
    problems.push(
      `worker name ${JSON.stringify(declaration.name)} is outside the wrangler name shape (lowercase letters, digits, and internal hyphens, at most 63 characters)`,
    );
  }
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(declaration.compatibilityDate)) {
    problems.push(
      `compatibility date ${JSON.stringify(declaration.compatibilityDate)} is outside the wrangler yyyy-mm-dd shape`,
    );
  }
  if (!isInsideProjectPath(declaration.entrypoint)) {
    problems.push(
      `entrypoint ${JSON.stringify(declaration.entrypoint)} is outside the generated project directory`,
    );
  }
  if (!isInsideProjectPath(declaration.assets.directory)) {
    problems.push(
      `assets directory ${JSON.stringify(declaration.assets.directory)} is outside the generated project directory`,
    );
  }
  if (!WRANGLER_HTML_HANDLING.has(declaration.assets.htmlHandling)) {
    problems.push(
      `assets html handling ${JSON.stringify(declaration.assets.htmlHandling)} is outside the wrangler html_handling values`,
    );
  }
  const bindingNames = [
    declaration.assets.binding,
    ...declaration.kvBindings,
    ...declaration.d1Bindings,
    ...declaration.r2Bindings,
    ...declaration.queueBindings,
  ];
  if (bindingNames.some((name) => !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name))) {
    problems.push(
      `binding names ${JSON.stringify(bindingNames)} contain a name outside the binding name shape (letters, digits, and underscores, not starting with a digit)`,
    );
  }
  if (new Set(bindingNames).size !== bindingNames.length) {
    problems.push(`binding names ${JSON.stringify(bindingNames)} contain a duplicate`);
  }
  if (problems.length > 0) {
    throw new Error(
      `kamski build: wrangler.jsonc cannot represent the Cloudflare worker declaration: ${problems.join("; ")}`,
    );
  }
}

export function wranglerJsoncSource(declaration: CloudflareWorkerDeclaration): string {
  assertWranglerRepresentable(declaration);
  const config: Record<string, unknown> = {
    name: declaration.name,
    main: declaration.entrypoint,
    compatibility_date: declaration.compatibilityDate,
    assets: {
      directory: declaration.assets.directory,
      binding: declaration.assets.binding,
      html_handling: declaration.assets.htmlHandling,
      run_worker_first: declaration.assets.runWorkerFirst,
    },
  };
  if (declaration.kvBindings.length > 0) {
    config.kv_namespaces = declaration.kvBindings.map((binding) => ({
      binding,
      id: `${declaration.name}-${binding.toLowerCase().replaceAll("_", "-")}`,
    }));
  }
  if (declaration.r2Bindings.length > 0) {
    config.r2_buckets = declaration.r2Bindings.map((binding) => ({
      binding,
      bucket_name: `${declaration.name}-${binding.toLowerCase().replaceAll("_", "-")}`,
    }));
  }
  if (declaration.queueBindings.length > 0) {
    config.queues = {
      producers: declaration.queueBindings.map((binding) => ({
        binding,
        queue: queueNameFor(declaration.name, binding),
      })),
      consumers: declaration.queueBindings.map((binding) => ({
        queue: queueNameFor(declaration.name, binding),
      })),
    };
  }
  if (declaration.crons.length > 0) {
    config.triggers = { crons: declaration.crons };
  }
  if (declaration.d1Bindings.length > 0) {
    config.d1_databases = declaration.d1Bindings.map((binding) => ({
      binding,
      database_name: `${declaration.name}-${binding.toLowerCase().replaceAll("_", "-")}`,
    }));
  }
  return `// kamski build が生成する wrangler 設定。手で編集しない。\n${JSON.stringify(config, null, 2)}\n`;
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
    "export type AppCtx = Awaited<ReturnType<typeof appServer.default.createCtx>>;",
    'if (Reflect.get(appServer, "cspNonce") !== undefined) {',
    '  throw new Error("kamski server file cspNonce is no longer used; the framework generates the CSP nonce and the policy is declared with csp in kamski.config.ts");',
    "}",
    "const serverDeclaration = assertServerDeclaration(appServer.default);",
    "const createCtxFactory = serverDeclaration.createCtx;",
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
