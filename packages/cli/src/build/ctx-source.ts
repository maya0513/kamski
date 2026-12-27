import type { SiteDeclaration } from "@kamski-js/core";

function siteDeclarationLiteral(declaration: SiteDeclaration): string {
  const entries: [string, string][] = [];
  if (declaration.site !== undefined) {
    entries.push(["site", declaration.site]);
  }
  if (declaration.siteOverrideEnv !== undefined) {
    entries.push(["siteOverrideEnv", declaration.siteOverrideEnv]);
  }
  return entries.length === 0
    ? "{}"
    : `{ ${entries.map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join(", ")} }`;
}

export function ctxSource(hasServerFile: boolean, siteDeclaration: SiteDeclaration): string[] {
  const declaration = `const siteDeclaration = ${siteDeclarationLiteral(siteDeclaration)};`;
  if (!hasServerFile) {
    return [
      "export type AppCtx = Record<string, unknown>;",
      declaration,
      "let workerEnv: unknown;",
      "let envBound = false;",
      "export function bindEnv(env: unknown): void {",
      "  if (!envBound) {",
      "    envBound = true;",
      "    workerEnv = env;",
      "  }",
      "}",
      "let sharedCtx: AppCtx | null = null;",
      "async function ensureCtx(): Promise<AppCtx> {",
      "  sharedCtx ??= Object.freeze({ site: resolveSite(siteDeclaration, workerEnv) });",
      "  return sharedCtx;",
      "}",
      "export async function getCtx(): Promise<AppCtx> {",
      "  return ensureCtx();",
      "}",
      "export async function drainJobs(): Promise<void> {}",
    ];
  }
  return [
    "export type AppCtx = Awaited<ReturnType<typeof appServer.default.createCtx>>;",
    'if (Reflect.get(appServer, "cspNonce") !== undefined) {',
    '  throw new Error("kamski server file cspNonce is no longer used; the framework generates the CSP nonce and the policy is declared with csp in kamski.config.ts");',
    "}",
    "const serverDeclaration = assertServerDeclaration(appServer.default);",
    "const createCtxFactory = serverDeclaration.createCtx;",
    declaration,
    "let workerEnv: unknown;",
    "let envBound = false;",
    "export function bindEnv(env: unknown): void {",
    "  if (!envBound) {",
    "    envBound = true;",
    "    workerEnv = env;",
    "  }",
    "}",
    "let ctxPromise: Promise<AppCtx> | null = null;",
    "let jobQueueRuntime: { drain: (() => Promise<void>) | null } | null = null;",
    "function ensureCtx(): Promise<AppCtx> {",
    "  if (ctxPromise === null) {",
    "    ctxPromise = (async (): Promise<AppCtx> => {",
    "      const created = await (createCtxFactory as (env: unknown, server: { site: string | undefined }) => unknown)(",
    "        workerEnv,",
    "        { site: resolveSite(siteDeclaration, workerEnv) },",
    "      );",
    "      const attached = attachJobQueue({",
    "        ctx: created,",
    "        ctxForJobs: async () => ctxPromise as Promise<AppCtx>,",
    "        env: workerEnv,",
    "        jobs: serverDeclaration.jobs ?? null,",
    '        runtime: envBound ? "workers" : "node",',
    "      });",
    "      jobQueueRuntime = attached.runtime;",
    "      return deepFreezePlain(attached.ctx) as AppCtx;",
    "    })();",
    "  }",
    "  return ctxPromise;",
    "}",
    "export async function getCtx(): Promise<AppCtx> {",
    "  return ensureCtx();",
    "}",
    "export async function drainJobs(): Promise<void> {",
    "  if (jobQueueRuntime === null) {",
    "    await ensureCtx();",
    "  }",
    "  await jobQueueRuntime?.drain?.();",
    "}",
  ];
}
