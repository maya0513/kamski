import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import {
  accessDescription,
  declaredResponseParts,
  emptyAccess,
  headerParametersOf,
  openApiResponseHeaders,
  responsesFromParts,
  type DeclaredResponsePart,
} from "./build/openapi-access.ts";
import { schemaToJsonSchema } from "./build/openapi-schema.ts";
import {
  assertSocketResponseHeadersDeclaration,
  normalizedResponseHeaders,
} from "./endpoints/declaration-checks-headers.ts";
import {
  assertDeclaredResponses,
  assertRequirementOpenApi,
} from "./endpoints/declaration-checks.ts";
import { assertDeclaration } from "./endpoints/endpoint-declaration.ts";

describe("openapi response headers", () => {
  it("omits description when undeclared and returns undefined when empty", () => {
    expect(openApiResponseHeaders({})).toBeUndefined();
    expect(
      openApiResponseHeaders({
        "x-a": { required: true },
        "x-b": { description: "Bee", required: false },
      }),
    ).toEqual({
      "x-a": { required: true, schema: { type: "string" } },
      "x-b": { description: "Bee", required: false, schema: { type: "string" } },
    });
  });
});

describe("declared response parts errors", () => {
  it("names the subject and status when a schema cannot be described", () => {
    expect(() =>
      declaredResponseParts({
        context: "GET /x",
        responses: { 418: { description: "Teapot", schema: { description: undefined } } },
        subject: "declared error",
      } as never),
    ).toThrow("its declared error schema for status 418");
  });

  it("names the requirement in its error subject", () => {
    const req = {
      kamskiKind: undefined,
      name: "guard",
      openapi: {
        responses: { 403: { description: "No", schema: { description: undefined } } },
      },
    };
    expect(() => accessDescription([req] as never, "GET /x")).toThrow(
      'its requirement "guard" error schema for status 403',
    );
  });
});

describe("access description dedupes cookies and csrf headers", () => {
  it("keeps each session cookie and csrf header once", () => {
    const session = { kamskiCookieName: "sid", kamskiKind: "session", name: "s1" };
    const session2 = { kamskiCookieName: "sid", kamskiKind: "session", name: "s2" };
    const csrf = { kamskiHeaderName: "x-csrf", kamskiKind: "csrf", name: "c1" };
    const csrf2 = { kamskiHeaderName: "x-csrf", kamskiKind: "csrf", name: "c2" };
    const access = accessDescription([session, session2, csrf, csrf2] as never, "GET /x");
    expect(access.sessionCookies).toEqual(["sid"]);
    expect(access.csrfHeaders).toEqual(["x-csrf"]);
  });
});

describe("header parameters merge", () => {
  it("keeps a required header parameter required and adds missing ones", () => {
    const access = emptyAccess();
    access.csrfHeaders.push("X-Csrf");
    access.headerParameters.push(
      { name: "x-opt", required: false },
      { name: "X-CSRF", required: false },
    );
    const params = headerParametersOf(access, [
      { in: "header", name: "x-opt", required: false, schema: { type: "string" } },
    ]);
    const byName = new Map(params.map((param) => [param.name, param]));
    expect(byName.get("x-csrf")).toMatchObject({ in: "header", required: true });
    expect(byName.get("x-opt")).toMatchObject({ required: false });
  });

  it("upgrades an existing declared parameter to required", () => {
    const access = emptyAccess();
    access.headerParameters.push({ name: "x-key", required: true });
    const params = headerParametersOf(access, [
      { in: "header", name: "X-Key", required: false, schema: { type: "string" } },
    ]);
    expect(params).toEqual([
      { in: "header", name: "X-Key", required: true, schema: { type: "string" } },
    ]);
  });
});

function part(description: string, required: boolean): DeclaredResponsePart {
  return {
    contentType: "application/json",
    description,
    headers: { "x-a": { required, schema: { type: "string" } } },
    schema: { type: "object" },
  };
}

describe("responses from parts", () => {
  it("sorts statuses, joins descriptions and intersects header requiredness", () => {
    const responses = responsesFromParts(
      new Map([
        [404, [part("Missing", true)]],
        [200, [part("Fine", true), part("Also fine", false)]],
      ]),
    );
    expect(Object.keys(responses)).toEqual(["200", "404"]);
    const ok = responses["200"] as {
      description: string;
      headers: Record<string, { required: boolean }>;
    };
    expect(ok.description).toBe("Fine; Also fine");
    expect(ok.headers["x-a"]?.required).toBe(false);
    const missing = responses["404"] as { headers: Record<string, { required: boolean }> };
    expect(missing.headers["x-a"]?.required).toBe(true);
  });

  it("keeps a header required only when every part requires it", () => {
    const both = responsesFromParts(new Map([[200, [part("A", true), part("A", true)]]]));
    const ok = both["200"] as { headers: Record<string, { required: boolean }> };
    expect(ok.headers["x-a"]?.required).toBe(true);
    const neither = responsesFromParts(new Map([[200, [part("A", false), part("A", false)]]]));
    const ok2 = neither["200"] as { headers: Record<string, { required: boolean }> };
    expect(ok2.headers["x-a"]?.required).toBe(false);
  });
});

describe("openapi schema conversion", () => {
  it("joins file types and omits absent array bounds", () => {
    expect(
      schemaToJsonSchema(
        v.file({ maxSize: 10, types: ["text/plain", "image/png"] }),
        "its body schema",
        "POST /x",
      ),
    ).toMatchObject({
      description: "File, at most 10 bytes; accepted types: text/plain, image/png.",
    });
    const unbounded = v.array(v.string());
    expect(schemaToJsonSchema(unbounded, "its body schema", "POST /x")).toEqual({
      items: { type: "string" },
      type: "array",
    });
    const bounded = v.array(v.string(), { maxLength: 3, minLength: 1 });
    expect(schemaToJsonSchema(bounded, "s", "POST /x")).toEqual({
      items: { type: "string" },
      maxItems: 3,
      minItems: 1,
      type: "array",
    });
  });
});

describe("openapi omitted optional fields", () => {
  it("does not carry undefined description or length fields", () => {
    const headers = openApiResponseHeaders({ "x-a": { required: true } });
    expect(Object.hasOwn(headers?.["x-a"] ?? {}, "description")).toBe(false);
    const array = schemaToJsonSchema(v.array(v.string()));
    expect(Object.hasOwn(array, "minItems")).toBe(false);
    expect(Object.hasOwn(array, "maxItems")).toBe(false);
    const parts = new Map<number, DeclaredResponsePart[]>([
      [200, [{ contentType: "application/json", description: "OK", headers: {}, schema: {} }]],
      [
        201,
        [
          { contentType: "application/json", description: "A", headers: {}, schema: {} },
          { contentType: "application/json", description: "B", headers: {}, schema: {} },
        ],
      ],
    ]);
    const responses = responsesFromParts(parts);
    expect(Object.hasOwn(responses["200"] as object, "headers")).toBe(false);
    expect(Object.hasOwn(responses["201"] as object, "headers")).toBe(false);
  });
});

describe("declaration exact messages and shapes", () => {
  it("omits undeclared header descriptions", () => {
    const normalized = normalizedResponseHeaders({ "X-A": { required: true } });
    expect(Object.hasOwn(normalized["x-a"] ?? {}, "description")).toBe(false);
  });

  it("rejects socket-owned response headers case-insensitively", () => {
    expect(() => {
      assertSocketResponseHeadersDeclaration({ Upgrade: "No" }, "GET /sock");
    }).toThrow('declares responseHeaders with the header "upgrade"');
  });

  it("names wrapped descriptions and requirement descriptions in full", () => {
    expect(() => {
      assertDeclaredResponses(
        { 404: { description: 42, schema: v.object({ ok: v.boolean() }) } } as never,
        "declared error",
        "GET /x",
      );
    }).toThrow("GET /x declares declared error for status 404 without a non-empty description");
    expect(() => {
      assertRequirementOpenApi({ name: "guard", openapi: { description: 42 } } as never, "GET /x");
    }).toThrow(
      'GET /x requirement "guard" declares an OpenAPI description that is not a non-empty string',
    );
  });

  it("rejects a function as a typed security scheme", () => {
    const scheme = Object.assign(() => undefined, { type: "apiKey" });
    expect(() => {
      assertRequirementOpenApi(
        {
          name: "guard",
          openapi: { securityScheme: { name: "apiKey", scheme } },
        } as never,
        "GET /x",
      );
    }).toThrow();
  });

  it("lists every method in declaration errors", () => {
    expect(() => {
      assertDeclaration({ method: "FETCH", output: {}, path: "/x" });
    }).toThrow("endpoint method must be one of DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT");
    expect(() => {
      assertDeclaration({ method: 42, output: {}, path: "/x" });
    }).toThrow(
      "endpoint method must be one of DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT: received number",
    );
  });
});
