import type { RawOutput } from "@kamski-js/core";
import type { RouteEntry } from "../endpoints/route-entry.ts";
import { outputKindOf } from "../endpoints/declaration-state.ts";
import { transportOf } from "../endpoints/transport-declaration.ts";
import { addPart, responsesFromParts } from "./openapi-access.ts";
import {
  applyCorsPreflightOperations,
  decorateCors,
  decorateIdempotency,
  decorateWebhook,
  openApiPathOf,
} from "./openapi-decorations.ts";
import { inputParameters, rateLimitExtension, requestBodyOf } from "./openapi-input.ts";
import {
  declaredErrorParts,
  frameworkParts,
  registerScheme,
  requirementParts,
  successPart,
  type Parameter,
  type Parts,
  type SchemeRegistry,
} from "./openapi-parts.ts";
import type { JsonSchema } from "./openapi-schema.ts";

export { schemaToJsonSchema } from "./openapi-schema.ts";

export interface OpenApiInfo {
  title: string;
  version: string;
}

function operationOf(
  entry: RouteEntry,
  siblings: readonly RouteEntry[],
  registry: SchemeRegistry,
): Record<string, unknown> {
  const { endpoint } = entry;
  const operation: Record<string, unknown> = {};
  const parameters: Parameter[] = [];
  const parts: Parts = new Map();
  const security: Record<string, string[]>[] = [];
  const successStatus = outputKindOf(endpoint.output) === "socket" ? 200 : endpoint.status;
  addPart(parts, successStatus, successPart(entry));
  if (outputKindOf(endpoint.output) === "raw") {
    for (const contentType of (endpoint.output as RawOutput).contentTypes.slice(1)) {
      addPart(parts, successStatus, { ...successPart(entry), contentType });
    }
  }
  declaredErrorParts(entry, parts);
  const descriptions = requirementParts(entry, parts, parameters, registry, security);
  frameworkParts(entry, parts);
  inputParameters(entry, parameters);
  if (endpoint.webhook !== undefined) {
    const name = registerScheme(
      registry,
      "webhookSignature",
      {
        in: "header",
        name: endpoint.webhook.signatureHeader,
        type: "apiKey",
      },
      `webhook:${endpoint.webhook.signatureHeader}`,
    );
    security.push({ [name]: [] });
    descriptions.push(
      "Signed webhook delivery: the signature is verified before the body is parsed.",
    );
  }
  decorateWebhook({ endpoint, operation, parameters, parts });
  decorateIdempotency({ endpoint, operation, parameters, parts });
  decorateCors({ endpoint, operation, parts, siblings });
  if (descriptions.length > 0) {
    operation.description = descriptions.join(" ");
  }
  if (endpoint.access?.kind === "required") {
    operation["x-kamski-requirements"] = endpoint.access.requires.map((requirement) => ({
      ...(requirement.openapi?.description === undefined
        ? {}
        : { description: requirement.openapi.description }),
      name: requirement.name,
    }));
  }
  const rateLimits = rateLimitExtension(endpoint);
  if (rateLimits !== undefined) {
    operation["x-kamski-rate-limits"] = rateLimits;
  }
  if (["DELETE", "PATCH", "POST", "PUT"].includes(endpoint.method)) {
    operation["x-kamski-transport"] = [...transportOf(endpoint)];
    if (endpoint.formResponse !== undefined) {
      operation["x-kamski-form-response"] =
        "redirect" in endpoint.formResponse
          ? { redirect: endpoint.formResponse.redirect }
          : { page: endpoint.formResponse.page };
    }
  }
  if (parameters.length > 0) {
    operation.parameters = parameters;
  }
  const requestBody = requestBodyOf(entry);
  if (requestBody !== undefined) {
    operation.requestBody = requestBody;
  }
  if (security.length > 0) {
    operation.security = security;
  }
  operation.responses = responsesFromParts(parts);
  return operation;
}

export function generateOpenApi(
  routes: readonly RouteEntry[],
  info: OpenApiInfo,
): Record<string, unknown> {
  const registry: SchemeRegistry = { byKey: new Map(), schemes: {} };
  const paths: Record<string, Record<string, unknown>> = {};
  for (const entry of routes) {
    const path = openApiPathOf(entry);
    const siblings = routes.filter((candidate) => candidate.path === entry.path);
    const pathItem = paths[path] ?? {};
    pathItem[entry.method.toLowerCase()] = operationOf(entry, siblings, registry);
    paths[path] = pathItem;
  }
  applyCorsPreflightOperations(paths, routes);
  const document: Record<string, unknown> = {
    info: { title: info.title, version: info.version },
    openapi: "3.1.0",
    paths,
  };
  if (Object.keys(registry.schemes).length > 0) {
    document.components = { securitySchemes: registry.schemes };
  }
  return document;
}

export type { JsonSchema };
