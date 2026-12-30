import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { defineEndpoint, generateOpenApi, type Endpoint } from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";

const PARTNER = "https://partner.example";

interface Operation {
  [key: string]: unknown;
  "x-kamski-cors"?: { allowHeaders: string[]; origins: string[] };
  description?: string;
  parameters?: { name: string; schema?: { enum?: string[] } }[];
  responses?: Record<
    string,
    {
      content?: Record<string, { schema?: unknown }>;
      headers?: Record<string, { required?: boolean }>;
    }
  >;
}

function documentOf(endpoints: Endpoint[]): { paths: Record<string, Record<string, Operation>> } {
  return generateOpenApi(
    endpoints.map((endpoint) => entryOf(endpoint)),
    { title: "Test", version: "1" },
  ) as { paths: Record<string, Record<string, Operation>> };
}

function operationOf(
  document: { paths: Record<string, Record<string, Operation>> },
  path: string,
  method: string,
): Operation {
  const operation = document.paths[path]?.[method];
  if (operation === undefined) {
    throw new Error(`missing operation ${method} ${path}`);
  }
  return operation;
}

describe("openapi cors", () => {
  it("documents the declaration, derived values, headers, and preflight", () => {
    const get = defineEndpoint(
      {
        auth: "public",
        cors: {
          credentials: true,
          exposeHeaders: ["x-total-count"],
          maxAge: 600,
          origins: [PARTNER],
        },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/api/products",
        responseHeaders: { "x-total-count": "Total" },
      },
      async () => ({ ok: true }),
    );
    const post = defineEndpoint(
      {
        auth: "public",
        cors: { origins: [PARTNER] },
        input: {
          body: v.object({ name: v.string() }),
          headers: v.object({ "x-api-key": v.string() }),
        },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/api/products",
      },
      async () => ({ ok: true }),
    );
    const document = documentOf([get, post]),
      getOperation = operationOf(document, "/api/products", "get"),
      postOperation = operationOf(document, "/api/products", "post");
    expect(getOperation["x-kamski-cors"]).toEqual({
      allowHeaders: ["x-kamski-transport"],
      allowMethods: ["GET", "POST"],
      credentials: true,
      exposeHeaders: ["x-total-count"],
      maxAge: 600,
      origins: [PARTNER],
    });
    expect(postOperation["x-kamski-cors"]?.allowHeaders).toEqual([
      "content-type",
      "x-api-key",
      "x-kamski-transport",
    ]);
    expect(
      getOperation.responses?.["200"]?.headers?.["access-control-allow-origin"]?.required,
    ).toBe(false);
    expect(
      getOperation.responses?.["200"]?.headers?.["access-control-allow-credentials"],
    ).toBeDefined();
    expect(
      getOperation.responses?.["200"]?.headers?.["access-control-expose-headers"],
    ).toBeDefined();
    expect(getOperation.responses?.["200"]?.headers?.vary).toBeDefined();
    expect(getOperation.responses?.["403"]?.content?.["application/json"]?.schema).toEqual({
      properties: { error: { const: "cors_forbidden" } },
      required: ["error"],
      type: "object",
    });
  });

  it("documents the preflight operation per method", () => {
    const get = defineEndpoint(
      {
        auth: "public",
        cors: {
          credentials: true,
          exposeHeaders: ["x-total-count"],
          maxAge: 600,
          origins: [PARTNER],
        },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/api/products",
        responseHeaders: { "x-total-count": "Total" },
      },
      async () => ({ ok: true }),
    );
    const post = defineEndpoint(
      {
        auth: "public",
        cors: { origins: [PARTNER] },
        input: {
          body: v.object({ name: v.string() }),
          headers: v.object({ "x-api-key": v.string() }),
        },
        invalidates: [],
        method: "POST",
        output: v.object({ ok: v.boolean() }),
        path: "/api/products",
      },
      async () => ({ ok: true }),
    );
    const optionsOperation = operationOf(documentOf([get, post]), "/api/products", "options");
    expect(optionsOperation.description).toContain("CORS preflight");
    expect(optionsOperation.parameters?.map((parameter) => parameter.name)).toEqual([
      "origin",
      "access-control-request-method",
      "access-control-request-headers",
    ]);
    expect(optionsOperation.parameters?.[1]?.schema?.enum).toEqual(["GET", "POST"]);
    expect(optionsOperation.responses?.["204"]?.headers?.["access-control-max-age"]).toBeDefined();
    expect(optionsOperation.responses?.["403"]).toBeDefined();
    expect(optionsOperation["x-kamski-cors-preflight"]).toEqual([
      {
        allowHeaders: ["x-kamski-transport"],
        allowMethods: ["GET"],
        credentials: true,
        exposeHeaders: ["x-total-count"],
        maxAge: 600,
        method: "GET",
        origins: [PARTNER],
      },
      {
        allowHeaders: ["content-type", "x-api-key", "x-kamski-transport"],
        allowMethods: ["POST"],
        credentials: false,
        method: "POST",
        origins: [PARTNER],
      },
    ]);
  });
});

describe("openapi cors absence", () => {
  it("leaves paths without cors untouched and keeps an explicit OPTIONS operation", () => {
    const plain = defineEndpoint(
      {
        auth: "public",
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/api/plain",
      },
      async () => ({ ok: true }),
    );
    const cors = defineEndpoint(
      {
        auth: "public",
        cors: { origins: ["*"] },
        method: "GET",
        output: v.object({ ok: v.boolean() }),
        path: "/api/mixed",
      },
      async () => ({ ok: true }),
    );
    const options = defineEndpoint(
      {
        auth: "public",
        method: "OPTIONS",
        output: v.object({ ok: v.boolean() }),
        path: "/api/mixed",
      },
      async () => ({ ok: true }),
    );
    const document = documentOf([plain, cors, options]);
    expect(document.paths["/api/plain"]?.options).toBeUndefined();
    expect(operationOf(document, "/api/plain", "get")["x-kamski-cors"]).toBeUndefined();
    expect(operationOf(document, "/api/mixed", "get")["x-kamski-cors"]?.origins).toEqual(["*"]);
    const mixedOptions = operationOf(document, "/api/mixed", "options");
    expect(mixedOptions["x-kamski-cors-preflight"]).toBeUndefined();
    expect(mixedOptions.responses?.["200"]).toBeDefined();
  });
});
