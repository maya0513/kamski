import {
  isMultipartBody,
  type CsvOutput,
  type RawOutput,
  type SocketOutput,
  type SseOutput,
} from "@kamski-js/core";
import type { SchemaDescription } from "@kamski-js/validation";
import type { Endpoint } from "./endpoint.ts";
import { outputKindOf } from "./declaration-state.ts";
import { transportOf } from "./transport-declaration.ts";
import { cacheTagTemplateOf } from "@kamski-js/core/internal";
import type { RouteEntry } from "./route-entry.ts";

export type StoreDeclarationData = { kind: "ctx" } | { kind: "store"; scope: string };

export interface EndpointDeclarationData {
  auth:
    | { kind: "public" }
    | {
        kind: "required";
        requirements: { dependsOn: string[]; name: string }[];
      };
  body: { description: unknown; kind: "json" | "multipart" | "none" };
  cors: {
    credentials: boolean;
    exposeHeaders: string[];
    maxAge: number | null;
    origins: string[];
  } | null;
  errors: { description: unknown; headers: unknown; status: number }[];
  formResponse: { page: string } | { redirect: string } | null;
  idempotency: {
    maxStoredResponseBytes: number;
    principal: "custom";
    retainCompletedMs: number;
    retainPendingMs: number;
    store: StoreDeclarationData;
  } | null;
  input: {
    headers: unknown;
    params: unknown;
    query: unknown;
  };
  invalidates: { kind: "dynamic" | "none" | "static"; templates: string[] };
  method: string;
  output: Record<string, unknown> & { kind: string };
  path: string;
  rateLimits: {
    count: string;
    key: string;
    limit: number;
    onMissingIp: string | null;
    resetOnSuccess: boolean;
    store: StoreDeclarationData;
    windowSeconds: number;
  }[];
  responseHeaders: Record<string, { description?: string; required: boolean }>;
  status: number;
  transport: string[];
  webhook: {
    contentType: string;
    signatureHeader: string;
    verify: "custom";
  } | null;
}

function plain(value: unknown): unknown {
  if (value === undefined || value === null) {
    return value ?? null;
  }
  if (value instanceof RegExp) {
    return { flags: value.flags, source: value.source };
  }
  if (Array.isArray(value)) {
    return value.map((entry) => plain(entry));
  }
  if (typeof value === "object") {
    const record: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined && typeof entry !== "function") {
        record[key] = plain(entry);
      }
    }
    return record;
  }
  return value;
}

function descriptionOf(schema: unknown): unknown {
  if (typeof schema !== "object" || schema === null) {
    return null;
  }
  const { description } = schema as { description?: SchemaDescription };
  return description === undefined ? null : plain(description);
}

function storeData(store: unknown): StoreDeclarationData {
  if (typeof store === "function") {
    return { kind: "ctx" };
  }
  const { scope } = store as { scope?: unknown };
  return { kind: "store", scope: typeof scope === "string" ? scope : "unknown" };
}

function outputData(endpoint: Endpoint): EndpointDeclarationData["output"] {
  const kind = outputKindOf(endpoint.output);
  switch (kind) {
    case "csv": {
      return {
        columns: (endpoint.output as CsvOutput).columns.map((column) => column.name),
        filename: (endpoint.output as CsvOutput).filename ?? null,
        kind,
      };
    }
    case "raw": {
      return { contentTypes: [...(endpoint.output as RawOutput).contentTypes], kind };
    }
    case "socket": {
      const messages = endpoint.output as SocketOutput;
      return {
        kind,
        receive: descriptionOf(messages.receive),
        send: descriptionOf(messages.send),
      };
    }
    case "sse": {
      const events: Record<string, unknown> = {};
      for (const [name, schema] of Object.entries((endpoint.output as SseOutput).events)) {
        events[name] = descriptionOf(schema);
      }
      return {
        error: descriptionOf((endpoint.output as SseOutput).error),
        events,
        kind,
      };
    }
    case "no-content": {
      return { kind };
    }
    default: {
      return { description: descriptionOf(endpoint.output), kind };
    }
  }
}

function invalidatesData(endpoint: Endpoint): EndpointDeclarationData["invalidates"] {
  const { invalidates } = endpoint;
  if (typeof invalidates === "function") {
    return { kind: "dynamic", templates: [] };
  }
  if (!Array.isArray(invalidates) || invalidates.length === 0) {
    return { kind: "none", templates: [] };
  }
  const templates: string[] = [];
  for (const target of invalidates) {
    const template = cacheTagTemplateOf(target);
    if (!templates.includes(template)) {
      templates.push(template);
    }
  }
  return { kind: "static", templates };
}

export function endpointDeclaration(endpoint: Endpoint): EndpointDeclarationData {
  const body = endpoint.input?.body;
  let bodyDeclaration: EndpointDeclarationData["body"];
  if (body === undefined) {
    bodyDeclaration = { description: null, kind: "none" };
  } else if (isMultipartBody(body)) {
    bodyDeclaration = { description: descriptionOf(body.schema), kind: "multipart" };
  } else {
    bodyDeclaration = { description: descriptionOf(body), kind: "json" };
  }
  const { formResponse } = endpoint;
  let formResponseDeclaration: EndpointDeclarationData["formResponse"] = null;
  if (formResponse !== undefined) {
    formResponseDeclaration =
      "redirect" in formResponse
        ? { redirect: formResponse.redirect }
        : { page: formResponse.page };
  }
  return {
    auth:
      endpoint.access?.kind === "required"
        ? {
            kind: "required",
            requirements: endpoint.access.requires.map((requirement) => ({
              dependsOn: (requirement.dependsOn ?? []).map((dependency) => dependency.name),
              name: requirement.name,
            })),
          }
        : { kind: "public" },
    body: bodyDeclaration,
    cors:
      endpoint.cors === undefined
        ? null
        : {
            credentials: endpoint.cors.credentials,
            exposeHeaders: [...endpoint.cors.exposeHeaders],
            maxAge: endpoint.cors.maxAge ?? null,
            origins: [...endpoint.cors.origins],
          },
    formResponse: formResponseDeclaration,
    errors: Object.entries(endpoint.errors ?? {})
      .map(([status, declared]) => ({
        description:
          outputKindOf(declared.schema) === "raw"
            ? { contentTypes: [...(declared.schema as RawOutput).contentTypes], kind: "raw" }
            : descriptionOf(declared.schema),
        headers: declared.headers === undefined ? null : plain(declared.headers),
        status: Number(status),
      }))
      .toSorted((a, b) => a.status - b.status),
    idempotency:
      endpoint.idempotency === undefined
        ? null
        : {
            maxStoredResponseBytes: endpoint.idempotency.maxStoredResponseBytes,
            principal: "custom",
            retainCompletedMs: endpoint.idempotency.retainCompletedMs,
            retainPendingMs: endpoint.idempotency.retainPendingMs,
            store: storeData(endpoint.idempotency.store),
          },
    input: {
      headers: descriptionOf(endpoint.input?.headers),
      params: descriptionOf(endpoint.input?.params),
      query: descriptionOf(endpoint.input?.query),
    },
    invalidates: invalidatesData(endpoint),
    method: endpoint.method,
    output: outputData(endpoint),
    path: endpoint.path,
    rateLimits: (endpoint.rateLimits ?? []).map((rateLimit) => ({
      count: rateLimit.count ?? "requests",
      key: typeof rateLimit.key === "function" ? "custom" : rateLimit.key,
      limit: rateLimit.limit,
      onMissingIp: rateLimit.onMissingIp ?? null,
      resetOnSuccess: rateLimit.resetOnSuccess ?? false,
      store: storeData(rateLimit.store),
      windowSeconds: rateLimit.windowSeconds,
    })),
    responseHeaders: plain(endpoint.responseHeaders ?? {}) as Record<
      string,
      { description?: string; required: boolean }
    >,
    status: endpoint.status,
    transport: [...transportOf(endpoint)],
    webhook:
      endpoint.webhook === undefined
        ? null
        : {
            contentType: endpoint.webhook.contentType,
            signatureHeader: endpoint.webhook.signatureHeader,
            verify: "custom",
          },
  };
}

export function routeDeclarations(entries: readonly RouteEntry[]): EndpointDeclarationData[] {
  return entries.map((entry) => endpointDeclaration(entry.endpoint));
}
