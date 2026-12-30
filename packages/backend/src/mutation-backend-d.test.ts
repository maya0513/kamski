import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { defineEndpoint } from "./index.ts";

import { parseWebhookBytes } from "./endpoints/body-webhook.ts";
import { assertCorsDeclaration } from "./endpoints/cors-declaration.ts";
import {
  applyCorsActualHeaders,
  corsOriginAllowed,
  corsPreflightResponse,
} from "./endpoints/cors.ts";
import { assertSseDeclaration } from "./endpoints/declaration-checks-headers.ts";
import { isStringLike } from "./endpoints/declaration-checks-schema.ts";
import {
  assertDeclaredResponses,
  assertRequirementOpenApi,
  requirementDependenciesProblem,
} from "./endpoints/declaration-checks.ts";
import { declarationState } from "./endpoints/declaration-state.ts";
import { entryOf, okHandler } from "./dispatch.test-helpers.ts";

const schema = v.object({ ok: v.boolean() });
const requirement = (extra: Record<string, unknown>): never =>
  ({ name: "req", resolve: () => ({ ok: true, value: true }), ...extra }) as never;

const formSchema = v.object({ a: v.string(), b: v.string(), tags: v.array(v.string()) });
const tagsSchema = v.object({ tags: v.array(v.string()) });

describe("webhook form bodies", () => {
  const webhook = {
    contentType: "application/x-www-form-urlencoded",
    signatureHeader: "x-sig",
    verify: async () => true,
  } as never;
  const request = new Request("http://x/", {
    headers: { "content-type": "application/x-www-form-urlencoded" },
    method: "POST",
  });
  const parse = (text: string): ReturnType<typeof parseWebhookBytes> =>
    parseWebhookBytes(formSchema, new TextEncoder().encode(text), request, {
      arrayKeys: new Set(),
      maxBodyBytes: 100,
      webhook,
    });

  it("reports each repeated non-array field once", () => {
    expect(parse("a=1&a=2&a=3&b=x&tags=t&tags=u").issues).toEqual([
      {
        code: "repeated_field",
        message: 'body field "a" must not be repeated',
        params: { field: "a" },
        path: ["body", "a"],
      },
    ]);
    expect(parse("a=1&a=2&b=x&b=y&tags=t").issues.map((issue) => issue.params?.field)).toEqual([
      "a",
      "b",
    ]);
    expect(parse("a=1&b=x&tags=t&tags=u").value).toEqual({ a: "1", b: "x", tags: ["t", "u"] });
    const optionalArray = v.optional(v.array(v.string()));
    const optionalTags = parseWebhookBytes(
      v.object({ tags: optionalArray }),
      new TextEncoder().encode("tags=t&tags=u"),
      request,
      { arrayKeys: new Set(), maxBodyBytes: 100, webhook },
    );
    expect(optionalTags.issues).toEqual([]);
    expect(optionalTags.value).toEqual({ tags: ["t", "u"] });
    const optionalString = v.optional(v.string());
    const optionalName = parseWebhookBytes(
      v.object({ name: optionalString }),
      new TextEncoder().encode("name=a&name=b"),
      request,
      { arrayKeys: new Set(), maxBodyBytes: 100, webhook },
    );
    expect(optionalName.issues.map((issue) => issue.code)).toEqual(["repeated_field"]);
  });

  it("answers payload_too_large for an oversized webhook body", async () => {
    const outcome = parseWebhookBytes(
      schema,
      new TextEncoder().encode("0123456789"),
      new Request("http://x/", { headers: { "content-type": "text/plain" }, method: "POST" }),
      {
        arrayKeys: new Set(),
        maxBodyBytes: 3,
        webhook: {
          contentType: "text/plain",
          signatureHeader: "x-sig",
          verify: async () => true,
        },
      },
    );
    expect(outcome.response?.status).toBe(413);
    await expect(outcome.response?.json()).resolves.toEqual({ error: "payload_too_large" });
  });
});

describe("cors declarations and preflight", () => {
  it("rejects every cors-owned expose header", () => {
    for (const header of [
      "access-control-allow-credentials",
      "access-control-allow-headers",
      "access-control-allow-methods",
      "access-control-allow-origin",
      "access-control-expose-headers",
      "access-control-max-age",
      "vary",
    ]) {
      expect(() =>
        assertCorsDeclaration(
          { exposeHeaders: [header], origins: ["https://partner.example"] },
          "endpoint GET /x",
        ),
      ).toThrow(`declares cors.exposeHeaders with "${header}"`);
    }
    expect(() =>
      assertCorsDeclaration(
        { exposeHeaders: ["x-a", 123], origins: ["https://partner.example"] },
        "endpoint GET /x",
      ),
    ).toThrow(TypeError);
    expect(() =>
      assertCorsDeclaration(
        { exposeHeaders: ["x-a", 123], origins: ["https://partner.example"] },
        "endpoint GET /x",
      ),
    ).toThrow("declares cors.exposeHeaders outside an array of header names");
  });

  it("merges vary and allows no origin without a cors declaration", () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        cors: { origins: ["https://partner.example"] },
        method: "GET",
        output: schema,
        path: "/x",
      },
      okHandler,
    );
    const headers = new Headers({ vary: "Accept-Encoding" });
    applyCorsActualHeaders(
      headers,
      endpoint,
      new Request("http://x/x", { headers: { origin: "https://partner.example" } }),
    );
    expect(headers.get("vary")).toBe("Accept-Encoding, Origin");
    expect(corsOriginAllowed({} as never, "Stryker was here!")).toBe(false);
  });

  it("lists only cors-allowed sibling methods in preflight", async () => {
    const allowed = defineEndpoint(
      {
        auth: "public",
        cors: { origins: ["https://partner.example"] },
        method: "GET",
        output: schema,
        path: "/x",
      },
      okHandler,
    );
    const plain = defineEndpoint(
      { auth: "public", method: "POST", invalidates: [], output: schema, path: "/x" },
      okHandler,
    );
    const other = defineEndpoint(
      {
        auth: "public",
        cors: { origins: ["https://other.example"] },
        invalidates: [],
        method: "DELETE",
        output: schema,
        path: "/x",
      },
      okHandler,
    );
    const response = corsPreflightResponse(
      [entryOf(allowed), entryOf(plain), entryOf(other)],
      new Request("http://x/x", {
        headers: {
          "access-control-request-method": "GET",
          origin: "https://partner.example",
        },
        method: "OPTIONS",
      }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-methods")).toBe("GET");
    const withBody = defineEndpoint(
      {
        auth: "public",
        cors: { origins: ["https://partner.example"] },
        input: { body: schema },
        invalidates: [],
        method: "POST",
        output: schema,
        path: "/submit",
      },
      okHandler,
    );
    const preflight = (requested: string): Response =>
      corsPreflightResponse(
        [entryOf(withBody)],
        new Request("http://x/submit", {
          headers: {
            "access-control-request-headers": requested,
            "access-control-request-method": "POST",
            origin: "https://partner.example",
          },
          method: "OPTIONS",
        }),
      );
    expect(preflight("content-type").status).toBe(204);
    const refused = preflight("x-evil");
    expect(refused.status).toBe(403);
    await expect(refused.json()).resolves.toEqual({ error: "cors_forbidden" });
  });
});

describe("declaration checks", () => {
  it("rejects every framework response header", () => {
    for (const header of [
      "connection",
      "content-encoding",
      "keep-alive",
      "proxy-authenticate",
      "proxy-authorization",
      "sec-websocket-accept",
      "sec-websocket-extensions",
      "sec-websocket-key",
      "sec-websocket-protocol",
      "sec-websocket-version",
      "te",
      "trailer",
      "transfer-encoding",
      "upgrade",
    ]) {
      expect(() =>
        defineEndpoint(
          {
            auth: "public",
            method: "GET",
            output: schema,
            path: "/x",
            responseHeaders: { [header]: { required: true } },
          },
          okHandler,
        ),
      ).toThrow(header);
    }
  });

  it("rejects a non-object sse error schema", () => {
    const events = { tick: v.object({ n: v.number() }) };
    expect(() => assertSseDeclaration({ error: null, events }, "GET", "endpoint GET /x")).toThrow(
      "declares sse error that is not a schema",
    );
    const callable = Object.assign(() => undefined, {
      description: { kind: "object", shape: {} },
      run: () => ({ ok: true, value: null }),
    });
    expect(() =>
      assertSseDeclaration({ error: callable, events }, "GET", "endpoint GET /x"),
    ).toThrow("declares sse error that is not a schema");
    expect(isStringLike({ kind: "literal", value: 1 } as never)).toBe(false);
    expect(isStringLike({ kind: "literal", value: "a" } as never)).toBe(true);
  });

  it("names dependency problems and declared response fields in full", () => {
    const base = { name: "base", resolve: () => ({ ok: true, value: 1 }) };
    const dependent = {
      dependsOn: [base],
      name: "dependent",
      resolve: () => ({ ok: true, value: 1 }),
    };
    expect(requirementDependenciesProblem([dependent] as never)).toEqual({
      dependency: "base",
      kind: "missing",
      requirement: "dependent",
    });
    expect(() =>
      assertDeclaredResponses(
        { 409: { schema: 123 } } as never,
        "error responses",
        "endpoint GET /x",
      ),
    ).toThrow(
      "endpoint GET /x declares error responses for status 409 with a schema that is neither a schema nor a raw output",
    );
    expect(() =>
      assertDeclaredResponses(
        { 409: { headers: {} } } as never,
        "error responses",
        "endpoint GET /x",
      ),
    ).toThrow(
      "endpoint GET /x declares error responses for status 409 with a schema that is neither a schema nor a raw output",
    );
    expect(() =>
      assertDeclaredResponses(
        { 409: { extra: 1, schema } } as never,
        "error responses",
        "endpoint GET /x",
      ),
    ).toThrow(
      'endpoint GET /x declares error responses for status 409 with the unknown field "extra": known fields are description, headers, schema',
    );
    expect(() => {
      assertRequirementOpenApi(
        requirement({ openapi: { description: "described" } }),
        "endpoint GET /x",
      );
    }).not.toThrow();
    expect(() => {
      assertRequirementOpenApi(requirement({ openapi: {} }), "endpoint GET /x");
    }).not.toThrow();
    const other = { name: "other", resolve: () => ({ ok: true, value: 1 }) };
    expect(requirementDependenciesProblem([other, dependent] as never)).toEqual({
      dependency: "base",
      kind: "missing",
      requirement: "dependent",
    });
    expect(
      assertDeclaredResponses(
        {
          409: {
            description: "Conflict",
            headers: { "x-a": { required: true } },
            schema,
          },
        },
        "error responses",
        "endpoint GET /x",
      ),
    ).toEqual({
      409: { description: "Conflict", headers: { "x-a": { required: true } }, schema },
    });
    expect(() =>
      assertDeclaredResponses(
        { 409: { description: "Conflict" } } as never,
        "error responses",
        "endpoint GET /x",
      ),
    ).toThrow(
      "endpoint GET /x declares error responses for status 409 with a schema that is neither a schema nor a raw output",
    );
  });
});

describe("declaration state", () => {
  it("keeps body array keys empty without a form webhook", () => {
    const plain = defineEndpoint(
      {
        auth: "public",
        input: { body: tagsSchema },
        invalidates: [],
        method: "POST",
        output: schema,
        path: "/plain",
      },
      okHandler,
    );
    expect([...declarationState(plain).bodyArrayKeys]).toEqual([]);
    const form = {
      access: { kind: "public" },
      input: {},
      method: "POST",
      output: schema,
      path: "/form",
      webhook: { contentType: "application/x-www-form-urlencoded" },
    };
    expect([...declarationState(form as never).bodyArrayKeys]).toEqual([]);
  });
});
