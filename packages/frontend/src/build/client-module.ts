export function clientModuleSource(args: {
  endpoints: {
    key: string;
    method: string;
    path: string;
    absPath: string;
    multipart: boolean;
    fields?: Record<string, { array?: boolean; required?: boolean }>;
  }[];
}): string {
  const lines: string[] = [
    "// kamski build が生成する型付きクライアント。手で編集しないこと。",
    'import { createApiClient, type ApiClient, type ApiClientOptions } from "@kamski-js/frontend/client";',
  ];
  for (const [i, ep] of args.endpoints.entries()) {
    lines.push(`import type endpoint${i} from ${JSON.stringify(ep.absPath)};`);
  }
  lines.push("", "export interface EndpointMap {");
  for (const [i, ep] of args.endpoints.entries()) {
    lines.push(`  ${JSON.stringify(ep.key)}: typeof endpoint${i};`);
  }
  lines.push(
    "}",
    "",
    "export function createClient(options?: ApiClientOptions): ApiClient<EndpointMap> {",
    "  return createApiClient<EndpointMap>([",
    ...args.endpoints.map(
      (ep) =>
        `    { key: ${JSON.stringify(ep.key)}, method: ${JSON.stringify(ep.method)}, path: ${JSON.stringify(ep.path)}${ep.multipart ? ", multipart: true" : ""}${ep.fields === undefined ? "" : `, bodyFields: ${JSON.stringify(ep.fields)}`} },`,
    ),
    "  ], options);",
    "}",
    "",
  );
  return lines.join("\n");
}
