import type { RouteEntry } from "../endpoints/route-entry.ts";
import { addResponsePart, type DeclaredResponsePart } from "./openapi-access.ts";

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
