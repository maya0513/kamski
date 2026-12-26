import type { RouteEntry } from "../endpoints/route-entry.ts";
import {
  addResponsePart,
  type AccessDescription,
  type DeclaredResponsePart,
  type OpenApiResponseHeader,
} from "./openapi-access.ts";
import type { RuntimeCors } from "../endpoints/cors-declaration.ts";

export function decorateIdempotency(args: {
  endpoint: RouteEntry["endpoint"];
  operation: Record<string, unknown>;
  parameters: Record<string, unknown>[];
  parts: Map<number, DeclaredResponsePart[]>;
}): void {
  const { endpoint, operation, parameters, parts } = args;
  if (endpoint.idempotency === undefined) {
    return;
  }
  operation["x-kamski-idempotency"] = {
    maxStoredResponseBytes: endpoint.idempotency.maxStoredResponseBytes,
    retainCompletedMs: endpoint.idempotency.retainCompletedMs,
    retainPendingMs: endpoint.idempotency.retainPendingMs,
  };
  parameters.push({
    description:
      "One key per logical operation, scoped to the authenticated principal. Repeating the same request with the same key replays the completed response instead of executing again; the same key with a different payload is refused, and a duplicate while the first request is in progress answers 409.",
    in: "header",
    name: "idempotency-key",
    required: true,
    schema: { maxLength: 512, pattern: "^[!-~]+$", type: "string" },
  });
  operation.parameters = parameters;
  for (const declared of parts.values()) {
    for (const part of declared) {
      part.headers = {
        ...part.headers,
        "idempotency-replayed": {
          description:
            "Present as true when this response is the stored response of the first request with the same Idempotency-Key, replayed without executing the handler again.",
          required: false,
          schema: { const: "true", type: "string" },
        },
      };
    }
  }
}

export function decorateWebhook(args: {
  endpoint: RouteEntry["endpoint"];
  operation: Record<string, unknown>;
  parameters: Record<string, unknown>[];
  parts: Map<number, DeclaredResponsePart[]>;
}): void {
  const { endpoint, operation, parameters, parts } = args;
  if (endpoint.webhook === undefined) {
    return;
  }
  operation["x-kamski-webhook"] = {
    contentType: endpoint.webhook.contentType,
    signatureHeader: endpoint.webhook.signatureHeader,
  };
  parameters.push({
    description:
      "The provider signature over the exact raw request body. The framework verifies it before parsing the body; a missing, malformed, or mismatched signature answers the same 400 without running the handler.",
    in: "header",
    name: endpoint.webhook.signatureHeader,
    required: true,
    schema: { type: "string" },
  });
  operation.parameters = parameters;
  addResponsePart({
    description: "Webhook signature verification failed",
    parts,
    schema: {
      properties: { error: { const: "webhook_signature_invalid" } },
      required: ["error"],
      type: "object",
    },
    status: 400,
  });
}

import { corsAllowHeaders } from "../endpoints/cors.ts";

function corsHeader(description: string): OpenApiResponseHeader {
  return { description, required: false, schema: { type: "string" } };
}

function originsOverlap(a: readonly string[], b: readonly string[]): boolean {
  return a.includes("*") || b.includes("*") || a.some((origin) => b.includes(origin));
}

function corsPolicyOf(entry: RouteEntry, declared: RuntimeCors): Record<string, unknown> {
  return {
    allowHeaders: corsAllowHeaders(entry.endpoint),
    allowMethods: [entry.method],
    credentials: declared.credentials,
    ...(declared.exposeHeaders.length === 0 ? {} : { exposeHeaders: [...declared.exposeHeaders] }),
    ...(declared.maxAge === undefined ? {} : { maxAge: declared.maxAge }),
    origins: [...declared.origins],
  };
}

export function decorateCors(args: {
  endpoint: RouteEntry["endpoint"];
  operation: Record<string, unknown>;
  parts: Map<number, DeclaredResponsePart[]>;
  siblings: readonly RouteEntry[];
}): void {
  const { endpoint, operation, parts, siblings } = args;
  if (endpoint.cors === undefined) {
    return;
  }
  const { cors } = endpoint;
  operation["x-kamski-cors"] = {
    allowHeaders: corsAllowHeaders(endpoint),
    allowMethods: [
      ...new Set(
        siblings
          .filter(
            (sibling) =>
              sibling.endpoint.cors !== undefined &&
              originsOverlap(sibling.endpoint.cors.origins, cors.origins),
          )
          .map((sibling) => sibling.method),
      ),
    ],
    credentials: cors.credentials,
    ...(cors.exposeHeaders.length === 0 ? {} : { exposeHeaders: [...cors.exposeHeaders] }),
    ...(cors.maxAge === undefined ? {} : { maxAge: cors.maxAge }),
    origins: [...cors.origins],
  };
  addResponsePart({
    description: "CORS origin is not declared for this endpoint",
    parts,
    schema: {
      properties: { error: { const: "cors_forbidden" } },
      required: ["error"],
      type: "object",
    },
    status: 403,
  });
  for (const declared of parts.values()) {
    for (const part of declared) {
      part.headers = {
        ...part.headers,
        "access-control-allow-origin": corsHeader(
          "Present when the request Origin is declared for this endpoint; * only for a non-credentialed wildcard declaration, otherwise the exact allowed origin.",
        ),
        ...(cors.credentials
          ? {
              "access-control-allow-credentials": corsHeader(
                "Present as true when the request Origin is declared, so the browser exposes the response to credentialed cross-origin code.",
              ),
            }
          : {}),
        ...(cors.exposeHeaders.length === 0
          ? {}
          : {
              "access-control-expose-headers": corsHeader(
                "Response headers cross-origin code may read when the request Origin is declared.",
              ),
            }),
        vary: corsHeader("Includes Origin because the CORS headers depend on the request origin."),
      };
    }
  }
}

export function corsPreflightOperation(
  entries: readonly RouteEntry[],
): Record<string, unknown> | undefined {
  const corsEntries = entries.flatMap((entry) =>
    entry.endpoint.cors === undefined ? [] : [{ cors: entry.endpoint.cors, entry }],
  );
  if (corsEntries.length === 0 || entries.some((entry) => entry.method === "OPTIONS")) {
    return undefined;
  }
  return {
    description:
      "CORS preflight, answered by the framework from the CORS declarations of this path without running a handler. A declared origin with a declared method and only derived or CORS-safelisted request headers answers 204; anything else answers 403 without CORS allow headers.",
    parameters: [
      {
        description: "The cross-origin caller origin.",
        in: "header",
        name: "origin",
        required: true,
        schema: { type: "string" },
      },
      {
        description: "The method of the actual request.",
        in: "header",
        name: "access-control-request-method",
        required: true,
        schema: { enum: corsEntries.map(({ entry }) => entry.method), type: "string" },
      },
      {
        description: "Non-safelisted headers of the actual request.",
        in: "header",
        name: "access-control-request-headers",
        required: false,
        schema: { type: "string" },
      },
    ],
    responses: {
      "204": {
        description: "Preflight accepted",
        headers: {
          "access-control-allow-credentials": corsHeader(
            "Present as true when the target endpoint declares credentials.",
          ),
          "access-control-allow-headers": corsHeader(
            "Request headers derived from the target endpoint declaration.",
          ),
          "access-control-allow-methods": corsHeader(
            "Methods of this path whose CORS declaration allows the origin.",
          ),
          "access-control-allow-origin": corsHeader("The allowed origin, or * for wildcard."),
          "access-control-max-age": corsHeader("Present when the target endpoint declares maxAge."),
          vary: corsHeader(
            "Origin, Access-Control-Request-Method, and Access-Control-Request-Headers.",
          ),
        },
      },
      "403": {
        content: {
          "application/json": {
            schema: {
              properties: { error: { const: "cors_forbidden" } },
              required: ["error"],
              type: "object",
            },
          },
        },
        description: "Preflight origin, method, or header is not declared",
        headers: {
          vary: corsHeader(
            "Origin, Access-Control-Request-Method, and Access-Control-Request-Headers.",
          ),
        },
      },
    },
    "x-kamski-cors-preflight": corsEntries.map(({ cors, entry }) =>
      Object.assign(corsPolicyOf(entry, cors), { method: entry.method }),
    ),
  };
}

export function openApiPathKey(path: string): string {
  return path.replaceAll(/\[(?:\.\.\.)?(?<name>[^\]]+)\]/gu, "{$<name>}");
}

export function applyCorsPreflightOperations(
  paths: Record<string, Record<string, unknown>>,
  routes: readonly RouteEntry[],
): void {
  for (const [pathKey, item] of Object.entries(paths)) {
    const preflight = corsPreflightOperation(
      routes.filter((entry) => openApiPathKey(entry.path) === pathKey),
    );
    if (preflight !== undefined) {
      item.options = preflight;
    }
  }
}

export function operationDescription(
  access: AccessDescription,
  endpoint: RouteEntry["endpoint"],
): string | undefined {
  const descriptions = [...access.descriptions];
  if (endpoint.webhook !== undefined) {
    descriptions.push(
      `Signed webhook: the ${endpoint.webhook.signatureHeader} header must carry a signature over the exact raw request body, verified before the body is parsed; a missing or invalid signature answers the same 400.`,
    );
  }
  return descriptions.length === 0 ? undefined : descriptions.join(" ");
}
