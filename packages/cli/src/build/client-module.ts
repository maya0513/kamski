import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { EndpointDeclarationData } from "@kamski-js/backend";
import type { ValidationMessages } from "./i18n-messages.ts";
import { isRecord, toPosix } from "./shared.ts";

export interface DiscoveryEndpoint {
  csrfCookieName: string | null;
  declaration: EndpointDeclarationData;
  file: string;
}

export interface ClientEndpoint {
  absPath: string;
  csrfCookieName?: string | null | undefined;
  declaration: EndpointDeclarationData;
}

function headerList(
  headers: Record<string, { required: boolean }> | null,
): { name: string; required: boolean }[] {
  if (headers === null) {
    return [];
  }
  return Object.entries(headers).map(([name, header]) => ({ name, required: header.required }));
}

interface BodyField {
  array?: true;
  format?: string;
  kind: string;
  required: boolean;
}

function bodyFieldOf(description: unknown): BodyField | null {
  if (!isRecord(description) || typeof description.kind !== "string") {
    return null;
  }
  if (description.kind === "optional") {
    const inner = bodyFieldOf(description.inner);
    return inner === null ? null : { ...inner, required: false };
  }
  if (description.kind === "array") {
    const inner = bodyFieldOf(description.item);
    return inner === null ? null : { ...inner, array: true, required: true };
  }
  if (description.kind === "object" || description.kind === "union") {
    return null;
  }
  const field: BodyField = { kind: description.kind, required: true };
  if (typeof description.format === "string") {
    field.format = description.format;
  }
  return field;
}

function bodyFieldsOf(declaration: EndpointDeclarationData): {
  fields: Record<string, BodyField> | null;
  unavailable: boolean;
} {
  const { body } = declaration;
  if (body.kind === "none") {
    return { fields: null, unavailable: false };
  }
  const { description } = body;
  if (!isRecord(description) || description.kind !== "object" || !isRecord(description.shape)) {
    return { fields: null, unavailable: body.kind === "json" };
  }
  const fields: Record<string, BodyField> = {};
  for (const [name, fieldDescription] of Object.entries(description.shape)) {
    const field = bodyFieldOf(fieldDescription);
    if (field === null) {
      return { fields: null, unavailable: true };
    }
    fields[name] = field;
  }
  return { fields, unavailable: false };
}

function routeDataSource(declaration: EndpointDeclarationData): string {
  const parts = [
    `key: ${JSON.stringify(`${declaration.method} ${declaration.path}`)}`,
    `method: ${JSON.stringify(declaration.method)}`,
    `path: ${JSON.stringify(declaration.path)}`,
  ];
  if (declaration.body.kind === "multipart") {
    parts.push("multipart: true");
  }
  if (declaration.cors !== null) {
    parts.push(`cors: { credentials: ${declaration.cors.credentials} }`);
  }
  if (declaration.output.kind === "no-content") {
    parts.push("noContent: true");
  }
  if (declaration.idempotency !== null) {
    parts.push("idempotency: true");
  }
  if (declaration.webhook !== null) {
    parts.push("webhook: true");
  }
  if (declaration.output.kind === "sse") {
    parts.push("sse: true");
  }
  if (declaration.output.kind === "socket") {
    parts.push("socket: true");
  }
  const { fields, unavailable } = bodyFieldsOf(declaration);
  if (unavailable) {
    parts.push("formUnavailable: true");
  }
  if (fields !== null && Object.keys(fields).length > 0) {
    parts.push(`bodyFields: ${JSON.stringify(fields)}`);
  }
  if (declaration.errors.length > 0) {
    parts.push(`errorStatuses: [${declaration.errors.map((error) => error.status).join(",")}]`);
    const raw = declaration.errors.filter(
      (error) => isRecord(error.description) && error.description.kind === "raw",
    );
    if (raw.length > 0) {
      parts.push(`rawErrorStatuses: [${raw.map((error) => error.status).join(",")}]`);
    }
  }
  const responseHeaders = headerList(declaration.responseHeaders);
  if (responseHeaders.length > 0) {
    parts.push(`responseHeaders: ${JSON.stringify(responseHeaders)}`);
  }
  const errorHeaders: Record<string, { name: string; required: boolean }[]> = {};
  for (const error of declaration.errors) {
    const headers = headerList(error.headers as Record<string, { required: boolean }> | null);
    if (headers.length > 0) {
      errorHeaders[String(error.status)] = headers;
    }
  }
  if (Object.keys(errorHeaders).length > 0) {
    parts.push(`errorHeaders: ${JSON.stringify(errorHeaders)}`);
  }
  return `{ ${parts.join(", ")} }`;
}

export function clientModuleSource(args: {
  endpoints: readonly ClientEndpoint[];
  validationMessages?: ValidationMessages | undefined;
}): string {
  const csrfNames = [
    ...new Set(
      args.endpoints
        .map((endpoint) => endpoint.csrfCookieName)
        .filter((name): name is string => typeof name === "string"),
    ),
  ];
  if (csrfNames.length > 1) {
    throw new Error(
      `endpoints declare different CSRF cookies (${csrfNames.join(", ")}): declare one CSRF cookie name for the app`,
    );
  }
  const csrfCookieName = csrfNames[0];
  const lines = [
    "// Typed client generated by kamski build. Do not edit by hand.",
    'import { createApiClient, type ApiCallErrors, type ApiCallEvents, type ApiCallHeaders, type ApiCallInput, type ApiCallOutput, type ApiCallResult, type ApiCallStreamError, type ApiClient, type ApiClientOptions } from "@kamski-js/frontend/client";',
  ];
  if (args.validationMessages?.messageFormat === "icu") {
    lines.push('import { formatIcuMessage } from "@kamski-js/i18n";');
  }
  for (const [index, endpoint] of args.endpoints.entries()) {
    lines.push(`import type endpoint${index} from ${JSON.stringify(toPosix(endpoint.absPath))};`);
  }
  lines.push("", "export interface EndpointMap {");
  for (const [index, endpoint] of args.endpoints.entries()) {
    lines.push(
      `  ${JSON.stringify(`${endpoint.declaration.method} ${endpoint.declaration.path}`)}: typeof endpoint${index};`,
    );
  }
  lines.push("}", "");
  if (csrfCookieName !== undefined) {
    lines.push(`export const csrfCookieName = ${JSON.stringify(csrfCookieName)};`, "");
  }
  for (const [name, helper] of [
    ["Inputs", "ApiCallInput"],
    ["Outputs", "ApiCallOutput"],
    ["Headers", "ApiCallHeaders"],
    ["Results", "ApiCallResult"],
    ["Errors", "ApiCallErrors"],
    ["Events", "ApiCallEvents"],
    ["StreamErrors", "ApiCallStreamError"],
  ] as const) {
    lines.push(
      `export type ${name} = { [K in keyof EndpointMap]: ${helper}<EndpointMap[K]> };`,
      "",
    );
  }
  lines.push(
    "export function createClient(options?: ApiClientOptions): ApiClient<EndpointMap> {",
    "  return createApiClient<EndpointMap>([",
  );
  for (const endpoint of args.endpoints) {
    lines.push(`    ${routeDataSource(endpoint.declaration)},`);
  }
  if (csrfCookieName === undefined && args.validationMessages === undefined) {
    lines.push("  ], options);");
  } else {
    lines.push("  ], {");
    if (csrfCookieName !== undefined) {
      lines.push(`    csrfCookieName: ${JSON.stringify(csrfCookieName)},`);
    }
    if (args.validationMessages !== undefined) {
      const validation = args.validationMessages;
      lines.push(
        `    validationMessages: { defaultLocale: ${JSON.stringify(validation.defaultLocale)}, messages: ${JSON.stringify(validation.messages)}${validation.messageFormat === "icu" ? ",\n      format: (locale, template, params) => formatIcuMessage(locale, template, params)," : ""} },`,
      );
    }
    lines.push("    ...options,", "  });");
  }
  lines.push("}", "");
  return lines.join("\n");
}

export function expectedClientSource(
  endpointList: readonly DiscoveryEndpoint[],
  endpointsAbsDir: string,
  validationMessages?: ValidationMessages,
): string {
  return clientModuleSource({
    endpoints: endpointList.map((endpoint) => ({
      absPath: join(endpointsAbsDir, endpoint.file),
      csrfCookieName: endpoint.csrfCookieName,
      declaration: endpoint.declaration,
    })),
    validationMessages,
  });
}

export async function writeClientModule(args: {
  endpointList: readonly DiscoveryEndpoint[];
  endpointsAbsDir: string;
  validationMessages?: ValidationMessages | undefined;
  workDir: string;
}): Promise<void> {
  if (args.endpointList.length === 0) {
    return;
  }
  await mkdir(args.workDir, { recursive: true });
  await writeFile(
    join(args.workDir, "client.ts"),
    expectedClientSource(args.endpointList, args.endpointsAbsDir, args.validationMessages),
  );
}

function declaredFileBytes(description: unknown): number {
  if (!isRecord(description)) {
    return 0;
  }
  if (description.kind === "file") {
    return typeof description.maxSize === "number" ? description.maxSize : 0;
  }
  if (description.kind === "object" && isRecord(description.shape)) {
    return Object.values(description.shape).reduce<number>(
      (sum, field) => sum + declaredFileBytes(field),
      0,
    );
  }
  if (description.kind === "array") {
    return declaredFileBytes(description.item);
  }
  if (description.kind === "optional") {
    return declaredFileBytes(description.inner);
  }
  if (description.kind === "union" && Array.isArray(description.options)) {
    return Math.max(0, ...description.options.map(declaredFileBytes));
  }
  return 0;
}

export function bodyLimitNotes(
  endpointList: readonly DiscoveryEndpoint[],
  maxBodyBytes = 1_000_000,
): string[] {
  const limit = maxBodyBytes;
  const notes: string[] = [];
  for (const endpoint of endpointList) {
    const declared = declaredFileBytes(endpoint.declaration.body.description);
    if (declared >= limit && declared > 0) {
      notes.push(
        `endpoint ${endpoint.declaration.method} ${endpoint.declaration.path} declares file fields reaching the maxBodyBytes limit of ${limit} bytes: raise maxBodyBytes in kamski.config.ts or lower the v.file maxSize declarations`,
      );
    }
  }
  return notes;
}

export {
  assertDiscoveryModule,
  checkClientFreshness,
  clientFileOf,
  discoverEndpoints,
  generateClientModuleEarly,
  type BuildBundle,
} from "./client-discovery.ts";
