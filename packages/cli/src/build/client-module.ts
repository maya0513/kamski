import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { BodyFieldShape } from "@kamski-js/core";
import { discoveryEntrySource } from "./generated-sources.ts";
import { writeFileWithDirs } from "@kamski-js/core/node";

export function clientModuleSource(args: {
  endpoints: {
    key: string;
    method: string;
    path: string;
    absPath: string;
    multipart: boolean;
    sse?: boolean;
    fields?: Record<string, BodyFieldShape>;
    formUnavailable?: boolean;
    errorStatuses?: readonly number[];
    rawErrorStatuses?: readonly number[];
  }[];
}): string {
  const lines: string[] = [
    "// kamski build が生成する型付きクライアント。手で編集しないこと。",
    'import { createApiClient, type ApiCallErrors, type ApiCallEvents, type ApiCallInput, type ApiCallOutput, type ApiCallStreamError, type ApiClient, type ApiClientOptions } from "@kamski-js/frontend/client";',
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
    "export type Inputs = { [K in keyof EndpointMap]: ApiCallInput<EndpointMap[K]> };",
    "",
    "export type Outputs = { [K in keyof EndpointMap]: ApiCallOutput<EndpointMap[K]> };",
    "",
    "export type Errors = { [K in keyof EndpointMap]: ApiCallErrors<EndpointMap[K]> };",
    "",
    "export type Events = { [K in keyof EndpointMap]: ApiCallEvents<EndpointMap[K]> };",
    "",
    "export type StreamErrors = { [K in keyof EndpointMap]: ApiCallStreamError<EndpointMap[K]> };",
    "",
    "export function createClient(options?: ApiClientOptions): ApiClient<EndpointMap> {",
    "  return createApiClient<EndpointMap>([",
    ...args.endpoints.map(
      (ep) =>
        `    { key: ${JSON.stringify(ep.key)}, method: ${JSON.stringify(ep.method)}, path: ${JSON.stringify(ep.path)}${ep.multipart ? ", multipart: true" : ""}${ep.fields === undefined ? "" : `, bodyFields: ${JSON.stringify(ep.fields)}`}${ep.formUnavailable === true ? ", formUnavailable: true" : ""}${ep.sse === true ? ", sse: true" : ""}${ep.errorStatuses === undefined || ep.errorStatuses.length === 0 ? "" : `, errorStatuses: ${JSON.stringify(ep.errorStatuses)}`}${ep.rawErrorStatuses === undefined || ep.rawErrorStatuses.length === 0 ? "" : `, rawErrorStatuses: ${JSON.stringify(ep.rawErrorStatuses)}`} },`,
    ),
    "  ], options);",
    "}",
    "",
  );
  return lines.join("\n");
}

export interface DiscoveryEndpoint {
  declaredFileBytes?: number | null;
  file: string;
  method: string;
  multipart: boolean;
  path: string;
  sse: boolean;
  fields?: Record<string, BodyFieldShape>;
  undescribedBody: boolean;
  errorStatuses: number[];
  rawErrorStatuses: number[];
}

export interface DiscoveryModule {
  endpointList: DiscoveryEndpoint[];
}

const DISCOVERY_ENTRY_FIELDS = [
  ["file", "string"],
  ["method", "string"],
  ["path", "string"],
  ["multipart", "boolean"],
  ["sse", "boolean"],
  ["undescribedBody", "boolean"],
] as const;

function isNumberList(value: unknown): boolean {
  return Array.isArray(value) && value.every((entry) => typeof entry === "number");
}

export function assertDiscoveryModule(value: unknown): DiscoveryModule {
  if (typeof value !== "object" || value === null) {
    throw new Error("kamski endpoint discovery produced an invalid module");
  }
  const list: unknown = (value as { endpointList?: unknown }).endpointList;
  if (!Array.isArray(list)) {
    throw new TypeError("kamski endpoint discovery produced an invalid endpoint list");
  }
  for (const item of list) {
    if (
      typeof item !== "object" ||
      item === null ||
      DISCOVERY_ENTRY_FIELDS.some(([name, kind]) => typeof Reflect.get(item, name) !== kind) ||
      !isNumberList(Reflect.get(item, "errorStatuses")) ||
      !isNumberList(Reflect.get(item, "rawErrorStatuses"))
    ) {
      throw new Error("kamski endpoint discovery produced an invalid endpoint entry");
    }
  }
  return value as DiscoveryModule;
}

export type SsrBundleBuilder = (entry: string, outDir: string) => Promise<void>;

export const DEFAULT_MAX_BODY_BYTES = 1_000_000;

export function bodyLimitNotes(
  endpointList: readonly DiscoveryEndpoint[],
  maxBodyBytes: number | undefined,
): string[] {
  const limit = maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES,
    notes: string[] = [];
  for (const ep of endpointList) {
    if (
      ep.declaredFileBytes !== undefined &&
      ep.declaredFileBytes !== null &&
      ep.declaredFileBytes >= limit
    ) {
      notes.push(
        `endpoint ${ep.method} ${ep.path} (${ep.file}) declares file fields totaling up to ${ep.declaredFileBytes} bytes, which reaches the maxBodyBytes limit of ${limit} bytes: the multipart body also carries the other fields and part headers, so raise maxBodyBytes in kamski.config.ts or lower the v.file maxSize values`,
      );
    }
  }
  return notes;
}

export async function discoverEndpoints(args: {
  workDir: string;
  endpointsFiles: readonly string[];
  endpointsAbsDir: string;
  buildBundle: SsrBundleBuilder;
}): Promise<DiscoveryEndpoint[]> {
  const entry = join(args.workDir, "internal", "entry-discovery.ts");
  await writeFileWithDirs(entry, discoveryEntrySource(args.endpointsFiles, args.endpointsAbsDir));
  const outDir = join(args.workDir, "internal", "discovery");
  await args.buildBundle(entry, outDir);
  const mod: unknown = await import(pathToFileURL(join(outDir, "entry-discovery.js")).href);
  return assertDiscoveryModule(mod).endpointList;
}

export async function generateClientModuleEarly(args: {
  workDir: string;
  endpointsFiles: readonly string[];
  endpointsAbsDir: string;
  buildBundle: SsrBundleBuilder;
  maxBodyBytes?: number | undefined;
}): Promise<string[]> {
  if (args.endpointsFiles.length === 0) {
    return [];
  }
  const endpointList = await discoverEndpoints(args);
  await writeClientModule(args.workDir, endpointList, args.endpointsAbsDir);
  return bodyLimitNotes(endpointList, args.maxBodyBytes);
}

export function expectedClientSource(
  endpointList: readonly DiscoveryEndpoint[],
  endpointsAbsDir: string,
): string {
  return clientModuleSource({
    endpoints: endpointList.map((ep) => ({
      absPath: join(endpointsAbsDir, ep.file),
      ...(ep.fields === undefined ? {} : { fields: ep.fields }),
      ...(ep.undescribedBody ? { formUnavailable: true } : {}),
      ...(ep.sse ? { sse: true } : {}),
      errorStatuses: ep.errorStatuses,
      rawErrorStatuses: ep.rawErrorStatuses,
      key: `${ep.method} ${ep.path}`,
      method: ep.method,
      multipart: ep.multipart,
      path: ep.path,
    })),
  });
}

export interface ClientFreshness {
  fresh: boolean;
  message: string;
}

export async function checkClientFreshness(args: {
  clientFile: string;
  workDir: string;
  endpointsFiles: readonly string[];
  endpointsAbsDir: string;
  buildBundle: SsrBundleBuilder;
}): Promise<ClientFreshness> {
  if (args.endpointsFiles.length === 0) {
    return existsSync(args.clientFile)
      ? {
          fresh: false,
          message: `generated client is stale: ${args.clientFile} exists but the app declares no endpoints; remove it or run kamski build`,
        }
      : { fresh: true, message: "generated client is fresh: the app declares no endpoints" };
  }
  if (!existsSync(args.clientFile)) {
    return {
      fresh: false,
      message: `generated client is stale: ${args.clientFile} is missing; run kamski build to generate it`,
    };
  }
  const endpointList = await discoverEndpoints(args),
    expected = expectedClientSource(endpointList, args.endpointsAbsDir),
    actual = await readFile(args.clientFile, "utf8");
  return actual === expected
    ? { fresh: true, message: "generated client is fresh" }
    : {
        fresh: false,
        message: `generated client is stale: ${args.clientFile} does not match the endpoint declarations; run kamski build to regenerate it`,
      };
}

export async function writeClientModule(
  workDir: string,
  endpointList: readonly DiscoveryEndpoint[],
  endpointsAbsDir: string,
): Promise<void> {
  if (endpointList.length === 0) {
    return;
  }
  await writeFileWithDirs(
    join(workDir, "client.ts"),
    expectedClientSource(endpointList, endpointsAbsDir),
  );
}
