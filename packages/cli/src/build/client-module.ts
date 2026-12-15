import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DEFAULT_MAX_BODY_BYTES } from "@kamski-js/backend";
import type { BodyFieldShape } from "@kamski-js/core";
import { discoveryEntrySource } from "./generated-sources.ts";
import type { GeneratedValidationMessages } from "./i18n-messages.ts";
import { quotedPath } from "./posix-path.ts";
import type { DiscoveryBundleBuilder } from "./server-bundle.ts";
import { writeFileWithDirs } from "@kamski-js/core/node";

export function clientModuleSource(args: {
  endpoints: {
    key: string;
    method: string;
    path: string;
    absPath: string;
    multipart: boolean;
    socket?: boolean;
    sse?: boolean;
    fields?: Record<string, BodyFieldShape>;
    formUnavailable?: boolean;
    errorStatuses?: readonly number[];
    rawErrorStatuses?: readonly number[];
    csrfCookieName?: string | null;
  }[];
  validationMessages?: GeneratedValidationMessages | undefined;
}): string {
  const csrfCookieNames = [
    ...new Set(
      args.endpoints
        .map((ep) => ep.csrfCookieName)
        .filter((name): name is string => name !== undefined && name !== null),
    ),
  ].toSorted();
  if (csrfCookieNames.length > 1) {
    throw new Error(
      `kamski build: the endpoint declarations name different CSRF cookies (${csrfCookieNames.join(", ")}): the generated client reads one CSRF cookie, so the endpoint declarations share one session manager`,
    );
  }
  const [csrfCookieName] = csrfCookieNames,
    validation = args.validationMessages,
    lines: string[] = [
      "// kamski build が生成する型付きクライアント。手で編集しないこと。",
      'import { createApiClient, type ApiCallErrors, type ApiCallEvents, type ApiCallInput, type ApiCallOutput, type ApiCallStreamError, type ApiClient, type ApiClientOptions } from "@kamski-js/frontend/client";',
      ...(validation?.messageFormat === "icu"
        ? ['import { formatIcuMessage } from "@kamski-js/i18n";']
        : []),
    ];
  for (const [i, ep] of args.endpoints.entries()) {
    lines.push(`import type endpoint${i} from ${quotedPath(ep.absPath)};`);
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
    ...(csrfCookieName === undefined
      ? []
      : [`export const csrfCookieName = ${JSON.stringify(csrfCookieName)};`, ""]),
    "export function createClient(options?: ApiClientOptions): ApiClient<EndpointMap> {",
    "  return createApiClient<EndpointMap>([",
    ...args.endpoints.map(
      (ep) =>
        `    { key: ${JSON.stringify(ep.key)}, method: ${JSON.stringify(ep.method)}, path: ${JSON.stringify(ep.path)}${ep.multipart ? ", multipart: true" : ""}${ep.fields === undefined ? "" : `, bodyFields: ${JSON.stringify(ep.fields)}`}${ep.formUnavailable === true ? ", formUnavailable: true" : ""}${ep.socket === true ? ", socket: true" : ""}${ep.sse === true ? ", sse: true" : ""}${ep.errorStatuses === undefined || ep.errorStatuses.length === 0 ? "" : `, errorStatuses: ${JSON.stringify(ep.errorStatuses)}`}${ep.rawErrorStatuses === undefined || ep.rawErrorStatuses.length === 0 ? "" : `, rawErrorStatuses: ${JSON.stringify(ep.rawErrorStatuses)}`} },`,
    ),
    ...(csrfCookieName === undefined && validation === undefined
      ? ["  ], options);"]
      : [
          "  ], {",
          ...(csrfCookieName === undefined
            ? []
            : [`    csrfCookieName: ${JSON.stringify(csrfCookieName)},`]),
          ...(validation === undefined
            ? []
            : [
                `    validationMessages: { defaultLocale: ${JSON.stringify(validation.defaultLocale)}, ${validation.messageFormat === "icu" ? "format: (locale, template, params) => formatIcuMessage(locale, template, params), " : ""}messages: ${JSON.stringify(validation.messages)} },`,
              ]),
          "    ...options,",
          "  });",
        ]),
    "}",
    "",
  );
  return lines.join("\n");
}

export interface DiscoveryEndpoint {
  csrfCookieName: string | null;
  declaredFileBytes?: number | null;
  file: string;
  method: string;
  multipart: boolean;
  path: string;
  socket: boolean;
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
  ["socket", "boolean"],
  ["sse", "boolean"],
  ["undescribedBody", "boolean"],
] as const;

function isNumberList(value: unknown): boolean {
  return Array.isArray(value) && value.every((entry) => typeof entry === "number");
}

export function assertDiscoveryModule(value: unknown): DiscoveryModule {
  if (typeof value !== "object" || value === null) {
    throw new Error(
      "kamski endpoint discovery must produce a module object: the generated discovery entry does not match this version of the framework, so rebuild the app",
    );
  }
  const list: unknown = (value as { endpointList?: unknown }).endpointList;
  if (!Array.isArray(list)) {
    throw new TypeError(
      "kamski endpoint discovery must produce an endpoint list: the generated discovery entry does not match this version of the framework, so rebuild the app",
    );
  }
  for (const item of list) {
    if (
      typeof item !== "object" ||
      item === null ||
      DISCOVERY_ENTRY_FIELDS.some(([name, kind]) => typeof Reflect.get(item, name) !== kind) ||
      (Reflect.get(item, "csrfCookieName") !== null &&
        typeof Reflect.get(item, "csrfCookieName") !== "string") ||
      !isNumberList(Reflect.get(item, "errorStatuses")) ||
      !isNumberList(Reflect.get(item, "rawErrorStatuses"))
    ) {
      throw new Error(
        "kamski endpoint discovery entries must carry key, method, and path strings: the generated discovery entry does not match this version of the framework, so rebuild the app",
      );
    }
  }
  return value as DiscoveryModule;
}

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
  buildBundle: DiscoveryBundleBuilder;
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
  buildBundle: DiscoveryBundleBuilder;
  maxBodyBytes?: number | undefined;
  validationMessages?: GeneratedValidationMessages | undefined;
}): Promise<string[]> {
  if (args.endpointsFiles.length === 0) {
    return [];
  }
  const endpointList = await discoverEndpoints(args);
  await writeClientModule({
    endpointList,
    endpointsAbsDir: args.endpointsAbsDir,
    validationMessages: args.validationMessages,
    workDir: args.workDir,
  });
  return bodyLimitNotes(endpointList, args.maxBodyBytes);
}

export function expectedClientSource(
  endpointList: readonly DiscoveryEndpoint[],
  endpointsAbsDir: string,
  validationMessages?: GeneratedValidationMessages,
): string {
  return clientModuleSource({
    validationMessages,
    endpoints: endpointList.map((ep) => ({
      absPath: join(endpointsAbsDir, ep.file),
      csrfCookieName: ep.csrfCookieName,
      ...(ep.fields === undefined ? {} : { fields: ep.fields }),
      ...(ep.undescribedBody ? { formUnavailable: true } : {}),
      ...(ep.socket ? { socket: true } : {}),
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
  buildBundle: DiscoveryBundleBuilder;
  validationMessages?: GeneratedValidationMessages | undefined;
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
    expected = expectedClientSource(endpointList, args.endpointsAbsDir, args.validationMessages),
    actual = await readFile(args.clientFile, "utf8");
  return actual === expected
    ? { fresh: true, message: "generated client is fresh" }
    : {
        fresh: false,
        message: `generated client is stale: ${args.clientFile} does not match the endpoint declarations; run kamski build to regenerate it`,
      };
}

export async function writeClientModule(args: {
  workDir: string;
  endpointList: readonly DiscoveryEndpoint[];
  endpointsAbsDir: string;
  validationMessages?: GeneratedValidationMessages | undefined;
}): Promise<void> {
  if (args.endpointList.length === 0) {
    return;
  }
  await writeFileWithDirs(
    join(args.workDir, "client.ts"),
    expectedClientSource(args.endpointList, args.endpointsAbsDir, args.validationMessages),
  );
}
