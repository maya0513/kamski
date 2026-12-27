import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { statusDescription, type DeclaredResponsePart } from "./build/openapi-access.ts";
import { decorateIdempotency, decorateWebhook } from "./build/openapi-decorations.ts";
import { generateOpenApi } from "./build/openapi.ts";

function partsOf(): Map<number, DeclaredResponsePart[]> {
  return new Map([
    [
      200,
      [
        {
          contentType: "application/json",
          description: "OK",
          headers: {},
          schema: { type: "object" },
        },
      ],
    ],
  ]);
}

describe("status descriptions", () => {
  it("names every declared status exactly", () => {
    const expected: Record<number, string> = {
      200: "OK",
      201: "Created",
      202: "Accepted",
      204: "No content",
      301: "Moved permanently",
      302: "Found",
      303: "See other",
      304: "Not modified",
      307: "Temporary redirect",
      308: "Permanent redirect",
      400: "Bad request",
      401: "Unauthorized",
      403: "Forbidden",
      404: "Not found",
      405: "Method not allowed",
      409: "Conflict",
      410: "Gone",
      412: "Precondition failed",
      413: "Payload too large",
      415: "Unsupported media type",
      422: "Unprocessable content",
      428: "Precondition required",
      429: "Too many requests",
      500: "Internal server error",
      503: "Service unavailable",
    };
    for (const [status, description] of Object.entries(expected)) {
      expect(statusDescription(Number(status))).toBe(description);
    }
    expect(statusDescription(418)).toBe("Status 418");
  });
});

describe("idempotency and webhook decoration", () => {
  it("writes the exact idempotency parameter, policy and replay header", () => {
    const operation: Record<string, unknown> = {},
      parameters: Record<string, unknown>[] = [],
      parts = partsOf();
    decorateIdempotency({
      endpoint: {
        idempotency: { maxStoredResponseBytes: 10, retainCompletedMs: 20, retainPendingMs: 30 },
      } as never,
      operation,
      parameters,
      parts,
    });
    expect(operation).toEqual({
      parameters: [
        {
          description:
            "One key per logical operation, scoped to the authenticated principal. Repeating the same request with the same key replays the completed response instead of executing again; the same key with a different payload is refused, and a duplicate while the first request is in progress answers 409.",
          in: "header",
          name: "idempotency-key",
          required: true,
          schema: { maxLength: 512, pattern: "^[!-~]+$", type: "string" },
        },
      ],
      "x-kamski-idempotency": {
        maxStoredResponseBytes: 10,
        retainCompletedMs: 20,
        retainPendingMs: 30,
      },
    });
    expect(parts.get(200)?.[0]?.headers).toEqual({
      "idempotency-replayed": {
        description:
          "Present as true when this response is the stored response of the first request with the same Idempotency-Key, replayed without executing the handler again.",
        required: false,
        schema: { const: "true", type: "string" },
      },
    });
  });

  it("writes the exact webhook parameter, policy and 400 part", () => {
    const operation: Record<string, unknown> = {},
      parameters: Record<string, unknown>[] = [],
      parts = partsOf();
    decorateWebhook({
      endpoint: {
        webhook: { contentType: "application/json", signatureHeader: "x-signature" },
      } as never,
      operation,
      parameters,
      parts,
    });
    expect(operation).toEqual({
      parameters: [
        {
          description:
            "The provider signature over the exact raw request body. The framework verifies it before parsing the body; a missing, malformed, or mismatched signature answers the same 400 without running the handler.",
          in: "header",
          name: "x-signature",
          required: true,
          schema: { type: "string" },
        },
      ],
      "x-kamski-webhook": { contentType: "application/json", signatureHeader: "x-signature" },
    });
    expect(parts.get(400)).toEqual([
      {
        contentType: "application/json",
        description: "Webhook signature verification failed",
        schema: {
          properties: { error: { const: "webhook_signature_invalid" } },
          required: ["error"],
          type: "object",
        },
      },
    ]);
  });

  it("names the webhook body schema when it is undescribed", () => {
    const entry = {
      auth: "public",
      endpoint: {
        access: { kind: "public" },
        errors: undefined,
        input: { body: { description: undefined } },
        output: v.object({ ok: v.boolean() }),
        responseHeaders: {},
        status: 200,
        webhook: {
          contentType: "application/json",
          signatureHeader: "x-signature",
          verify: () => true,
        },
      },
      method: "POST",
      path: "/hook",
      segments: [{ kind: "static", value: "hook" }],
    } as never;
    expect(() => generateOpenApi([entry], { title: "T", version: "0" })).toThrow(
      "its webhook body schema",
    );
  });

  it("marks only rest segments as rest parameters", () => {
    const entry = {
      auth: "public",
      endpoint: {
        access: { kind: "public" },
        errors: undefined,
        input: {
          params: v.object({ "Stryker was here!": v.optional(v.string()), id: v.string() }),
        },
        output: v.object({ ok: v.boolean() }),
        responseHeaders: {},
        status: 200,
      },
      method: "GET",
      path: "/[id]",
      segments: [{ kind: "param", name: "id" }],
    } as never;
    const doc = generateOpenApi([entry], { title: "T", version: "0" }) as {
      paths: Record<string, Record<string, { parameters: Record<string, unknown>[] }>>;
    };
    expect(doc.paths["/{id}"]?.get?.parameters).toEqual([
      { in: "path", name: "Stryker was here!", required: false, schema: { type: "string" } },
      { in: "path", name: "id", required: true, schema: { type: "string" } },
    ]);
  });
});
