import { isMultipartBody } from "@kamski-js/core";
import type { Endpoint } from "../endpoints/endpoint.ts";
import type { RouteEntry } from "../endpoints/route-entry.ts";
import { transportOf } from "../endpoints/transport-declaration.ts";
import { schemaToJsonSchema } from "./openapi-schema.ts";
import { contextOf, type Parameter } from "./openapi-parts.ts";

export function inputParameters(entry: RouteEntry, parameters: Parameter[]): void {
  const { endpoint } = entry;
  const context = contextOf(entry);
  const params = endpoint.input?.params;
  if (params !== undefined) {
    if (params.description === undefined) {
      throw new Error(`${context} declares its params schema without a description`);
    }
    if (params.description.kind !== "object") {
      throw new Error(`${context} must declare an object schema for path parameters`);
    }
    const restNames = new Set(
      entry.segments.filter((segment) => segment.kind === "rest").map((segment) => segment.name),
    );
    for (const [name, field] of Object.entries(params.description.shape)) {
      const parameter: Parameter = {
        in: "path",
        name,
        required: field.kind !== "optional",
        schema: schemaToJsonSchema({ description: field } as never, "its params schema", context),
      };
      if (restNames.has(name)) {
        parameter.description =
          'Rest parameter: the value is the array of remaining path segments, written in the path as the segments joined by "/" with each segment percent-encoded. An empty array omits the segment entirely; the parameter stays required in this document because the declaration always supplies it.';
        parameter.required = true;
        parameter["x-kamski-rest"] = true;
      }
      parameters.push(parameter);
    }
  }
  const query = endpoint.input?.query;
  if (query !== undefined) {
    if (query.description === undefined) {
      throw new Error(`${context} declares its query schema without a description`);
    }
    if (query.description.kind === "object") {
      for (const [name, field] of Object.entries(query.description.shape)) {
        parameters.push({
          in: "query",
          name,
          required: field.kind !== "optional",
          schema: schemaToJsonSchema({ description: field } as never, "its query schema", context),
        });
      }
    }
  }
  const headers = endpoint.input?.headers;
  if (headers !== undefined && headers.description?.kind === "object") {
    for (const [name, field] of Object.entries(headers.description.shape)) {
      const existing = parameters.find(
        (parameter) =>
          parameter.in === "header" && String(parameter.name).toLowerCase() === name.toLowerCase(),
      );
      if (existing !== undefined) {
        continue;
      }
      parameters.push({
        in: "header",
        name,
        required: field.kind !== "optional",
        schema: schemaToJsonSchema({ description: field } as never, "its headers schema", context),
      });
    }
  }
}

export function requestBodyOf(entry: RouteEntry): Record<string, unknown> | undefined {
  const { endpoint } = entry;
  const body = endpoint.input?.body;
  if (body === undefined) {
    return undefined;
  }
  const context = contextOf(entry);
  const transport = transportOf(endpoint);
  const form = transport.includes("form");
  if (isMultipartBody(body)) {
    const schema = schemaToJsonSchema(body.schema, "its multipart body schema", context);
    return {
      content: {
        "multipart/form-data": { schema },
        ...(form ? { "application/x-www-form-urlencoded": { schema } } : {}),
      },
      required: true,
    };
  }
  const contentType = endpoint.webhook?.contentType ?? "application/json";
  const position =
    endpoint.webhook === undefined ? "its JSON body schema" : "its webhook body schema";
  const schema = schemaToJsonSchema(body as never, position, context);
  const content: Record<string, { schema: typeof schema }> = {};
  if (transport.includes("fetch") || endpoint.webhook !== undefined) {
    content[contentType] = { schema };
  }
  if (form) {
    content["application/x-www-form-urlencoded"] = { schema };
    content["multipart/form-data"] = { schema };
  }
  return { content, required: true };
}

export function rateLimitExtension(endpoint: Endpoint): Record<string, unknown>[] | undefined {
  if (endpoint.rateLimits === undefined) {
    return undefined;
  }
  return endpoint.rateLimits.map((rateLimit) => ({
    count: rateLimit.count ?? "requests",
    key:
      typeof rateLimit.key === "function"
        ? "custom"
        : (rateLimit.key ?? (rateLimit as { keyKind?: string }).keyKind),
    limit: rateLimit.limit,
    ...(rateLimit.onMissingIp === undefined ? {} : { onMissingIp: rateLimit.onMissingIp }),
    windowSeconds: rateLimit.windowSeconds,
  }));
}
