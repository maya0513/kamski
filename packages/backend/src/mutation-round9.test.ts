import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import type { DeclaredResponsePart } from "./build/openapi-access.ts";
import { decorateCors } from "./build/openapi-decorations.ts";
import { applyCorsActualHeaders, corsPreflightResponse } from "./endpoints/cors.ts";
import { createDispatcher, defineEndpoint, socket, sse, type Endpoint } from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";

const PARTNER = "https://partner.example",
  OTHER = "https://other.example";

function declare(extra: Record<string, unknown>): Endpoint {
  return defineEndpoint(
    {
      auth: "public",
      method: "GET",
      output: v.object({ ok: v.boolean() }),
      path: "/api/products",
      ...extra,
    } as never,
    (async () => ({ ok: true })) as never,
  );
}

function corsEndpoint(origins: string[] | undefined): never {
  return {
    access: { kind: "public" },
    cors:
      origins === undefined
        ? undefined
        : { credentials: false, exposeHeaders: [], maxAge: undefined, origins },
    idempotency: undefined,
    input: {},
  } as never;
}

function corsEntry(method: string, origins: string[] | undefined): never {
  return {
    auth: "public",
    endpoint: corsEndpoint(origins),
    method,
    path: "/x",
    segments: [],
  } as never;
}

describe("declaration shapes", () => {
  it("rejects a null cors, idempotency, or webhook declaration as a non-object", () => {
    expect(() => declare({ cors: null })).toThrow("cors as a non-object");
    expect(() => declare({ idempotency: null })).toThrow("idempotency as a non-object");
    expect(() => declare({ webhook: null })).toThrow("webhook as a non-object");
  });

  it("rejects a function as an error response declaration even when it mimics a schema", () => {
    const mimic = Object.assign(() => ({ ok: true }), {
      description: { kind: "string" },
      run: () => ({ ok: true as const, value: "x" }),
    });
    expect(() => declare({ errors: { 422: mimic } })).toThrow("neither a schema nor a raw output");
  });

  it("names the socket and sse placement rule when status 204 is declared beside them", () => {
    expect(() =>
      declare({
        output: socket({ receive: v.string(), send: v.string() }),
        status: 204,
      }),
    ).toThrow("declares status, errors, or rateLimits beside a socket output");
    expect(() => declare({ output: sse({ tick: v.string() }), status: 204 })).toThrow(
      "declares status, errors, or rateLimits beside sse events",
    );
  });
});

describe("cors vary merging", () => {
  it("recognizes Origin in an existing Vary list written with spaces around the commas", () => {
    const request = new Request("http://localhost/x", {
      headers: { origin: PARTNER },
      method: "GET",
    });
    for (const vary of ["Accept-Encoding, Origin", "Origin , Accept-Encoding"]) {
      const headers = new Headers({ vary });
      applyCorsActualHeaders(headers, corsEndpoint([PARTNER]), request);
      expect(headers.get("vary")).toBe(vary);
    }
  });

  it("answers a preflight with only the methods whose declaration allows the origin", () => {
    const response = corsPreflightResponse(
      [corsEntry("GET", [PARTNER]), corsEntry("POST", [OTHER]), corsEntry("PUT", undefined)],
      new Request("http://localhost/x", {
        headers: { "access-control-request-method": "GET", origin: PARTNER },
        method: "OPTIONS",
      }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-methods")).toBe("GET");
    expect(response.headers.get("vary")).toBe(
      "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
    );
  });
});

describe("cors openapi overlap", () => {
  it("includes a sibling method that shares only some of its origins with this endpoint", () => {
    const operation: Record<string, unknown> = {},
      parts = new Map<number, DeclaredResponsePart[]>([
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
    decorateCors({
      endpoint: corsEndpoint([PARTNER]),
      operation,
      parts,
      siblings: [
        corsEntry("GET", [PARTNER]),
        corsEntry("POST", [PARTNER, OTHER]),
        corsEntry("DELETE", [OTHER]),
      ],
    });
    expect((operation["x-kamski-cors"] as Record<string, unknown>).allowMethods).toEqual([
      "GET",
      "POST",
    ]);
  });
});

describe("webhook verify failure", () => {
  it("answers the signature failure when verify rejects asynchronously", async () => {
    let handled = 0;
    const endpoint = defineEndpoint(
        {
          auth: "public",
          input: { body: v.object({ event: v.string() }) },
          invalidates: [],
          method: "POST",
          output: v.object({ ok: v.boolean() }),
          path: "/webhooks/payment",
          webhook: {
            contentType: "application/json",
            signatureHeader: "x-signature",
            verify: async () => {
              throw new Error("secret unavailable");
            },
          },
        },
        async () => {
          handled += 1;
          return { ok: true };
        },
      ),
      errors: unknown[] = [],
      response = await createDispatcher([entryOf(endpoint)], null, {
        hooks: {
          onError: ({ error }: { error: unknown }) => {
            errors.push(error);
          },
        },
      })(
        new Request("http://localhost/webhooks/payment", {
          body: '{"event":"payment.succeeded"}',
          headers: { "content-type": "application/json", "x-signature": "bad" },
          method: "POST",
        }),
      );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "webhook_signature_invalid" });
    expect(errors).toHaveLength(1);
    expect(handled).toBe(0);
  });
});
