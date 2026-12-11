import { join } from "node:path";
import type { OpenApiOptions } from "@kamski-js/backend";

export function feedsSource(feedsFiles: string[]): string[] {
  if (feedsFiles.length === 0) {
    return [
      "export async function renderFeeds(): Promise<{ path: string; xml: string }[]> {",
      "  return [];",
      "}",
    ];
  }
  return [
    "const feedDefinitions = [",
    ...feedsFiles.map((file, i) => `  assertFeedDefinition(feed${i}, ${JSON.stringify(file)}),`),
    "];",
    "export async function renderFeeds(): Promise<{ path: string; xml: string }[]> {",
    "  const ctx = await ensureCtx();",
    "  return Promise.all(feedDefinitions.map(async (definition) => renderFeed(definition, { ctx })));",
    "}",
  ];
}

export function hooksSource(hasServerFile: boolean): string[] {
  if (!hasServerFile) {
    return ["export const hooks: RuntimeHooks<AppCtx> | null = null;"];
  }
  return [
    'const hooksExport: unknown = Reflect.get(appServer, "hooks");',
    "if (hooksExport !== undefined) {",
    '  if (typeof hooksExport !== "object" || hooksExport === null) {',
    '    throw new Error("kamski server file hooks must be an object");',
    "  }",
    '  for (const key of ["onRequest", "onResponse", "onError"]) {',
    "    const member: unknown = Reflect.get(hooksExport, key);",
    '    if (member !== undefined && typeof member !== "function") {',
    '      throw new Error("kamski server file hooks." + key + " must be a function");',
    "    }",
    "  }",
    "}",
    "export const hooks: RuntimeHooks<AppCtx> | null = (hooksExport ?? null) as RuntimeHooks<AppCtx> | null;",
  ];
}

export function cspNonceSource(hasServerFile: boolean): string[] {
  if (!hasServerFile) {
    return ["const cspNonce: ((request: Request) => string | undefined) | null = null;"];
  }
  return [
    'const cspNonceExport: unknown = Reflect.get(appServer, "cspNonce");',
    'if (cspNonceExport !== undefined && typeof cspNonceExport !== "function") {',
    '  throw new Error("kamski server file cspNonce must be a function");',
    "}",
    "const cspNonce: ((request: Request) => string | undefined) | null = (cspNonceExport ?? null) as ((request: Request) => string | undefined) | null;",
  ];
}

export function backendSource(args: {
  pages: { pattern: string }[];
  endpointsFiles: string[];
  openapi: OpenApiOptions | null;
}): string[] {
  if (args.endpointsFiles.length === 0) {
    return [
      "export const endpointList: { file: string; method: string; path: string }[] = [];",
      "export const openApiDocument: Record<string, unknown> | null = null;",
      "export async function executeBackend(_request: Request): Promise<Response | null> {",
      "  return null;",
      "}",
    ];
  }
  return [
    "const discoveredEndpoints: DiscoveredEndpoint[] = [",
    ...args.endpointsFiles.map(
      (file, i) => `  { endpoint: endpoint${i}, file: ${JSON.stringify(file)} },`,
    ),
    "];",
    "const backendRoutes = createRouteEntries(discoveredEndpoints);",
    `assertNoEndpointConflicts(${JSON.stringify(args.pages.map((page) => page.pattern))}, backendRoutes);`,
    "export const endpointList: { file: string; method: string; path: string }[] =",
    "  discoveredEndpoints.map((found) => ({",
    "    file: found.file,",
    "    method: found.endpoint.method,",
    "    path: found.endpoint.path,",
    "  }));",
    args.openapi === null
      ? "export const openApiDocument: Record<string, unknown> | null = null;"
      : `export const openApiDocument: Record<string, unknown> | null = generateOpenApi(backendRoutes, ${JSON.stringify(args.openapi)});`,
    "export async function executeBackend(request: Request): Promise<Response | null> {",
    "  ensurePageCacheStore();",
    "  return dispatchRequest(backendRoutes, request, {",
    "    ctx: await ensureCtx(),",
    "    ...(hooks === null ? {} : { hooks }),",
    "  });",
    "}",
  ];
}

export function discoveryEntrySource(
  endpointsFiles: readonly string[],
  endpointsAbsDir: string,
): string {
  const lines = endpointsFiles.map(
    (file, i) => `import endpoint${i} from ${JSON.stringify(join(endpointsAbsDir, file))};`,
  );
  if (endpointsFiles.length > 0) {
    lines.push(
      'import { bodyFieldShapes, hasUndescribedBody, isMultipartBody, isSseOutput } from "@kamski-js/backend";',
    );
  }
  lines.push("export const endpointList = [");
  for (const [i, file] of endpointsFiles.entries()) {
    lines.push(
      `  { fields: bodyFieldShapes(endpoint${i}.input.body), file: ${JSON.stringify(file)}, method: endpoint${i}.method, multipart: isMultipartBody(endpoint${i}.input.body), path: endpoint${i}.path, sse: isSseOutput(endpoint${i}.output), undescribedBody: hasUndescribedBody(endpoint${i}.input.body) },`,
    );
  }
  lines.push("];");
  return `${lines.join("\n")}\n`;
}
