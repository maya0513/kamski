import type { Endpoint } from "../endpoints/endpoint.ts";
import type { RouteEntry } from "../endpoints/route-entry.ts";
import { derivedAllowHeaders } from "../endpoints/cors.ts";
import { addPart, type DeclaredResponsePart, type OpenApiHeader } from "./openapi-access.ts";
import { errorBodySchema } from "./openapi-schema.ts";

type Parts = Map<number, DeclaredResponsePart[]>;
type Operation = Record<string, unknown>;
type Parameter = Record<string, unknown>;

function header(description: string): OpenApiHeader {
  return { description, required: false, schema: { type: "string" } };
}

function originsOverlap(left: readonly string[], right: readonly string[]): boolean {
  return left.some((origin) => origin === "*" || right.includes("*") || right.includes(origin));
}

function corsPolicy(endpoint: Endpoint, siblings: readonly RouteEntry[]): Record<string, unknown> {
  const cors = endpoint.cors as NonNullable<Endpoint["cors"]>;
  const policy: Record<string, unknown> = {
    allowHeaders: derivedAllowHeaders(endpoint),
    allowMethods: siblings
      .filter(
        (sibling) =>
          sibling.endpoint.cors !== undefined &&
          originsOverlap(cors.origins, sibling.endpoint.cors.origins),
      )
      .map((sibling) => sibling.method),
    credentials: cors.credentials,
    origins: [...cors.origins],
  };
  if (cors.exposeHeaders.length > 0) {
    policy.exposeHeaders = [...cors.exposeHeaders];
  }
  if (cors.maxAge !== undefined) {
    policy.maxAge = cors.maxAge;
  }
  return policy;
}

function corsHeaders(endpoint: Endpoint): Record<string, OpenApiHeader> {
  const cors = endpoint.cors as NonNullable<Endpoint["cors"]>;
  const headers: Record<string, OpenApiHeader> = {
    "access-control-allow-origin": header(
      "Present when the request Origin is declared for this endpoint; * only for a non-credentialed wildcard declaration, otherwise the exact allowed origin.",
    ),
    vary: header("Includes Origin because the CORS headers depend on the request origin."),
  };
  if (cors.credentials) {
    headers["access-control-allow-credentials"] = header(
      "Present as true when the request Origin is declared, so the browser exposes the response to credentialed cross-origin code.",
    );
  }
  if (cors.exposeHeaders.length > 0) {
    headers["access-control-expose-headers"] = header(
      "Response headers cross-origin code may read when the request Origin is declared.",
    );
  }
  return headers;
}

export function decorateCors(args: {
  endpoint: Endpoint;
  operation: Operation;
  parts: Parts;
  siblings: readonly RouteEntry[];
}): void {
  if (args.endpoint.cors === undefined) {
    return;
  }
  args.operation["x-kamski-cors"] = corsPolicy(args.endpoint, args.siblings);
  const headers = corsHeaders(args.endpoint);
  for (const statusParts of args.parts.values()) {
    for (const part of statusParts) {
      part.headers = { ...part.headers, ...headers };
    }
  }
  addPart(args.parts, 403, {
    contentType: "application/json",
    description: "CORS origin is not declared for this endpoint",
    headers,
    schema: errorBodySchema("cors_forbidden"),
  });
}

export function corsPreflightOperation(
  entries: readonly RouteEntry[],
): Record<string, unknown> | null {
  const corsEntries = entries.filter((entry) => entry.endpoint.cors !== undefined);
  if (corsEntries.length === 0) {
    return null;
  }
  const vary = header("Origin, Access-Control-Request-Method, and Access-Control-Request-Headers.");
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
        schema: {
          enum: corsEntries.map((entry) => entry.method),
          type: "string",
        },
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
          "access-control-allow-credentials": header(
            "Present as true when the target endpoint declares credentials.",
          ),
          "access-control-allow-headers": header(
            "Request headers derived from the target endpoint declaration.",
          ),
          "access-control-allow-methods": header(
            "Methods of this path whose CORS declaration allows the origin.",
          ),
          "access-control-allow-origin": header("The allowed origin, or * for wildcard."),
          "access-control-max-age": header("Present when the target endpoint declares maxAge."),
          vary,
        },
      },
      "403": {
        content: {
          "application/json": { schema: errorBodySchema("cors_forbidden") },
        },
        description: "Preflight origin, method, or header is not declared",
        headers: { vary },
      },
    },
    "x-kamski-cors-preflight": corsEntries.map((entry) => ({
      ...corsPolicy(entry.endpoint, [entry]),
      method: entry.method,
    })),
  };
}

export function applyCorsPreflightOperations(
  paths: Record<string, Record<string, unknown>>,
  entries: readonly RouteEntry[],
): void {
  const byPath = new Map<string, RouteEntry[]>();
  for (const entry of entries) {
    const list = byPath.get(entry.path) ?? [];
    list.push(entry);
    byPath.set(entry.path, list);
  }
  for (const [path, pathEntries] of byPath) {
    if (pathEntries.some((entry) => entry.method === "OPTIONS")) {
      continue;
    }
    const operation = corsPreflightOperation(pathEntries);
    if (operation === null) {
      continue;
    }
    const openApiPath = openApiPathOf(pathEntries[0] as RouteEntry);
    const pathItem = paths[path] ?? paths[openApiPath];
    if (pathItem !== undefined) {
      pathItem.options = operation;
    }
  }
}

export function openApiPathOf(entry: RouteEntry): string {
  const segments = entry.segments.map((segment) =>
    segment.kind === "static" ? segment.value : `{${segment.name}}`,
  );
  return `/${segments.join("/")}`;
}

export function decorateIdempotency(args: {
  endpoint: Endpoint;
  operation: Operation;
  parameters: Parameter[];
  parts: Parts;
}): void {
  const declaration = args.endpoint.idempotency;
  if (declaration === undefined) {
    return;
  }
  args.parameters.push({
    description:
      "One key per logical operation, scoped to the authenticated principal. Repeating the same request with the same key replays the completed response instead of executing again; the same key with a different payload is refused, and a duplicate while the first request is in progress answers 409.",
    in: "header",
    name: "idempotency-key",
    required: true,
    schema: { maxLength: 512, pattern: "^[!-~]+$", type: "string" },
  });
  args.operation.parameters = args.parameters;
  args.operation["x-kamski-idempotency"] = {
    maxStoredResponseBytes: declaration.maxStoredResponseBytes,
    retainCompletedMs: declaration.retainCompletedMs,
    retainPendingMs: declaration.retainPendingMs,
  };
  for (const [status, statusParts] of args.parts) {
    if (status === 404 || status === 500) {
      continue;
    }
    for (const part of statusParts) {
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
  endpoint: Endpoint;
  operation: Operation;
  parameters: Parameter[];
  parts: Parts;
}): void {
  const declaration = args.endpoint.webhook;
  if (declaration === undefined) {
    return;
  }
  args.parameters.push({
    description:
      "The provider signature over the exact raw request body. The framework verifies it before parsing the body; a missing, malformed, or mismatched signature answers the same 400 without running the handler.",
    in: "header",
    name: declaration.signatureHeader,
    required: true,
    schema: { type: "string" },
  });
  args.operation.parameters = args.parameters;
  args.operation["x-kamski-webhook"] = {
    contentType: declaration.contentType,
    signatureHeader: declaration.signatureHeader,
  };
  addPart(args.parts, 400, {
    contentType: "application/json",
    description: "Webhook signature verification failed",
    schema: errorBodySchema("webhook_signature_invalid"),
  });
}
