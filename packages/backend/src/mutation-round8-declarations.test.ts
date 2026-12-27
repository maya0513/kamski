import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { markWorkersRuntime, resetStoreScopeGuard } from "@kamski-js/core/internal";
import { createMemoryEndpointIdempotencyStore } from "./index.ts";
import { assertCorsDeclaration } from "./endpoints/cors-declaration.ts";
import {
  assertDeclaredResponses,
  assertRequirementOpenApi,
} from "./endpoints/declaration-checks.ts";
import { assertResponseHeadersDeclaration } from "./endpoints/declaration-checks-headers.ts";
import {
  assertIdempotencyDeclaration,
  mergeIdempotencyErrors,
} from "./endpoints/idempotency-declaration.ts";
import { assertWebhookDeclaration } from "./endpoints/webhook-declaration.ts";

const CTX = "endpoint POST /x";
const PARTNER = "https://partner.example";
const verify = (): boolean => true;

describe("cors declaration edges", () => {
  it("refuses every safelisted response header in exposeHeaders", () => {
    for (const name of [
      "cache-control",
      "content-language",
      "content-length",
      "content-type",
      "expires",
      "last-modified",
      "pragma",
    ]) {
      expect(() =>
        assertCorsDeclaration({ exposeHeaders: [name], origins: [PARTNER] }, CTX),
      ).toThrow(
        `${CTX} declares cors.exposeHeaders with "${name}": browsers already expose that header cross-origin, so remove it from exposeHeaders`,
      );
    }
  });

  it("refuses non-object declarations and names the known fields", () => {
    for (const value of ["cors", 42, () => undefined, [PARTNER]]) {
      expect(() => assertCorsDeclaration(value, CTX)).toThrow(
        `${CTX} declares cors as a non-object: declare { origins, credentials?, exposeHeaders?, maxAge? }`,
      );
    }
    expect(() => assertCorsDeclaration({ bogus: true, origins: [PARTNER] }, CTX)).toThrow(
      `${CTX} declares cors with an unknown field "bogus": known fields are credentials, exposeHeaders, maxAge, origins; allowMethods and allowHeaders are derived from the endpoint declaration`,
    );
  });

  it("accepts the longest maxAge browsers honor", () => {
    expect(assertCorsDeclaration({ maxAge: 86_400, origins: [PARTNER] }, CTX)?.maxAge).toBe(86_400);
    expect(() => assertCorsDeclaration({ maxAge: 86_401, origins: [PARTNER] }, CTX)).toThrow(
      "whole seconds from 0 to 86400",
    );
  });
});

describe("webhook declaration edges", () => {
  it("refuses every reserved signature header", () => {
    for (const name of [
      "connection",
      "content-length",
      "content-type",
      "cookie",
      "host",
      "origin",
      "referer",
      "transfer-encoding",
      "upgrade",
    ]) {
      expect(() =>
        assertWebhookDeclaration(
          { contentType: "application/json", signatureHeader: name, verify },
          CTX,
        ),
      ).toThrow(
        `${CTX} declares webhook.signatureHeader "${name}": declare a provider signature header name such as "x-signature"; headers the transport or browser owns cannot carry the signature`,
      );
    }
  });

  it("refuses non-object declarations and names the known fields", () => {
    for (const value of ["webhook", 42, () => undefined, []]) {
      expect(() => assertWebhookDeclaration(value, CTX)).toThrow(
        `${CTX} declares webhook as a non-object: declare { contentType, signatureHeader, verify } beside the payload schema in input.body`,
      );
    }
    expect(() =>
      assertWebhookDeclaration(
        { bogus: true, contentType: "application/json", signatureHeader: "x-sig", verify },
        CTX,
      ),
    ).toThrow(
      `${CTX} declares webhook with an unknown field "bogus": known fields are contentType, signatureHeader, verify, and the payload schema belongs in input.body`,
    );
  });

  it("accepts only whole supported media type essences", () => {
    for (const contentType of ["a/b/c+json", "application/vnd.example+jsonx"]) {
      expect(() =>
        assertWebhookDeclaration({ contentType, signatureHeader: "x-sig", verify }, CTX),
      ).toThrow(`${CTX} declares webhook.contentType "${contentType}"`);
    }
    expect(
      assertWebhookDeclaration(
        { contentType: "application/vnd.example+json", signatureHeader: "x-sig", verify },
        CTX,
      )?.contentType,
    ).toBe("application/vnd.example+json");
  });
});

describe("idempotency declaration edges", () => {
  const declaration = {
    maxStoredResponseBytes: 1_000_000,
    principal: () => "user-1",
    retainCompletedMs: 2_592_000_000,
    retainPendingMs: 2_592_000_000,
    store: createMemoryEndpointIdempotencyStore(),
  };

  it("accepts the retention and stored-response bounds", () => {
    expect(assertIdempotencyDeclaration(declaration, CTX)).toMatchObject({
      maxStoredResponseBytes: 1_000_000,
      retainCompletedMs: 2_592_000_000,
      retainPendingMs: 2_592_000_000,
    });
    expect(
      assertIdempotencyDeclaration({ ...declaration, maxStoredResponseBytes: 1 }, CTX)
        ?.maxStoredResponseBytes,
    ).toBe(1);
  });

  it("refuses non-object declarations and names the known fields", () => {
    for (const value of ["idempotency", 42, () => undefined]) {
      expect(() => assertIdempotencyDeclaration(value, CTX)).toThrow(
        `${CTX} declares idempotency as a non-object: declare { store, principal, retainPendingMs, retainCompletedMs, maxStoredResponseBytes }`,
      );
    }
    expect(() => assertIdempotencyDeclaration({ ...declaration, bogus: true }, CTX)).toThrow(
      `${CTX} declares idempotency with an unknown field "bogus": known fields are maxStoredResponseBytes, principal, retainCompletedMs, retainPendingMs, store`,
    );
  });

  it("registers the store under the endpoint label for the workers guard", () => {
    resetStoreScopeGuard();
    try {
      assertIdempotencyDeclaration(declaration, CTX);
      expect(() => {
        markWorkersRuntime();
      }).toThrow(`${CTX} idempotency uses an endpoint idempotency store with scope "process"`);
    } finally {
      resetStoreScopeGuard();
    }
  });

  it("merges the exact framework errors beside declared errors", () => {
    const merged = mergeIdempotencyErrors(
      {
        400: v.object({ error: v.literal("bad_input") }),
        409: v.object({ error: v.literal("taken") }),
        418: v.object({ error: v.literal("teapot") }),
        422: v.object({ error: v.literal("stale") }),
      },
      CTX,
    ) as Record<number, { description: string; schema: { run(value: unknown): { ok: boolean } } }>;
    expect(Object.keys(merged)).toEqual(["400", "409", "418", "422"]);
    expect(merged[400]?.description).toBe(
      "Bad request; The Idempotency-Key header is missing or invalid: send one key per logical operation, as a non-empty string of at most 512 visible ASCII characters.",
    );
    expect(merged[409]?.description).toBe(
      "Conflict; A request with the same Idempotency-Key for the same principal is still in progress: retry the same request with the same key after a wait.",
    );
    expect(merged[422]?.description).toBe(
      "Unprocessable content; The Idempotency-Key was already used with a different payload for the same principal: use a new key for a new logical operation.",
    );
    expect(merged[400]?.schema.run({ error: "idempotency_key_required" }).ok).toBe(true);
    expect(merged[400]?.schema.run({ error: "idempotency_key_invalid" }).ok).toBe(true);
    expect(merged[400]?.schema.run({ error: "" }).ok).toBe(false);
    expect(
      (merged[418] as unknown as { run(value: unknown): { ok: boolean } }).run({ error: "teapot" })
        .ok,
    ).toBe(true);
  });
});

describe("declared response checks", () => {
  it("accepts the error status bounds and refuses outside them", () => {
    const schema = v.object({ error: v.string() });
    expect(() => {
      assertDeclaredResponses({ 300: schema, 599: schema }, "error responses", CTX);
    }).not.toThrow();
    for (const status of [299, 600]) {
      expect(() => {
        assertDeclaredResponses({ [status]: schema }, "error responses", CTX);
      }).toThrow(
        `${CTX} declares error responses with status ${status}: declared error statuses are integers from 300 to 599`,
      );
    }
  });

  it("refuses declared responses that are neither schema nor raw output", () => {
    for (const declared of ["nope", 42, null, () => undefined]) {
      expect(() => {
        assertDeclaredResponses({ 400: declared } as never, "error responses", CTX);
      }).toThrow(
        `${CTX} declares error responses for status 400 that is neither a schema nor a raw output`,
      );
    }
  });

  it("names the subject of an undescribed error schema", () => {
    const undescribed = { description: undefined, run: () => ({ ok: true }) };
    expect(() => {
      assertDeclaredResponses({ 400: undescribed } as never, "error responses", CTX);
    }).toThrow(`${CTX} declares its error responses schema for status 400 without a description`);
  });

  it("refuses every framework-owned response header", () => {
    for (const name of [
      "access-control-allow-credentials",
      "access-control-allow-headers",
      "access-control-allow-methods",
      "access-control-allow-origin",
      "access-control-expose-headers",
      "access-control-max-age",
      "content-length",
      "content-type",
      "set-cookie",
      "vary",
      "x-content-type-options",
      "x-kamski-declared-error",
    ]) {
      expect(() => {
        assertResponseHeadersDeclaration({ [name]: "Owned" }, "responseHeaders", CTX);
      }).toThrow(
        `${CTX} declares responseHeaders with the header "${name}": the framework owns that header and the declaration covers the remaining response headers`,
      );
    }
  });

  it("checks requirement scheme names and error subjects exactly", () => {
    const scheme = {
      dependsOn: [],
      name: "guard",
      openapi: { securityScheme: { name: "apiKey!", scheme: { type: "apiKey" } } },
    };
    expect(() => {
      assertRequirementOpenApi(scheme as never, CTX);
    }).toThrow(
      `${CTX} requirement "guard" declares an OpenAPI security scheme name outside the scheme name shape: apiKey!`,
    );
    const responses = {
      dependsOn: [],
      name: "guard",
      openapi: { responses: { 299: v.object({ error: v.string() }) } },
    };
    expect(() => {
      assertRequirementOpenApi(responses as never, CTX);
    }).toThrow(
      `${CTX} declares requirement "guard" error responses with status 299: declared error statuses are integers from 300 to 599`,
    );
  });
});
