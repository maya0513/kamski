import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import type { DeclaredResponsePart } from "./build/openapi-access.ts";
import {
  applyCorsPreflightOperations,
  corsPreflightOperation,
  decorateCors,
} from "./build/openapi-decorations.ts";
import { generateOpenApi } from "./build/openapi.ts";
import { defineEndpoint } from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";

function header(description: string): Record<string, unknown> {
  return { description, required: false, schema: { type: "string" } };
}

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

function corsEndpoint(cors: Record<string, unknown>): never {
  return {
    access: { kind: "public" },
    cors: { credentials: false, exposeHeaders: [], maxAge: undefined, origins: [], ...cors },
    input: {},
  } as never;
}

function corsEntry(method: string, path: string, cors: Record<string, unknown> | undefined): never {
  return {
    auth: "public",
    endpoint: {
      access: { kind: "public" },
      cors:
        cors === undefined
          ? undefined
          : { credentials: false, exposeHeaders: [], maxAge: undefined, origins: [], ...cors },
      input: {},
    },
    method,
    path,
    segments: [],
  } as never;
}

function allowMethods(origins: string[], siblings: [string, string[] | undefined][]): unknown {
  const operation: Record<string, unknown> = {};
  decorateCors({
    endpoint: corsEndpoint({ origins }),
    operation,
    parts: partsOf(),
    siblings: siblings.map(([method, siblingOrigins]) =>
      corsEntry(
        method,
        "/x",
        siblingOrigins === undefined ? undefined : { origins: siblingOrigins },
      ),
    ),
  });
  return (operation["x-kamski-cors"] as Record<string, unknown>).allowMethods;
}

describe("cors decoration", () => {
  it("writes the exact policy, 403 part and response headers", () => {
    const operation: Record<string, unknown> = {},
      parts = partsOf(),
      endpoint = corsEndpoint({
        credentials: true,
        exposeHeaders: ["x-total-count"],
        maxAge: 600,
        origins: ["https://partner.example"],
      });
    decorateCors({
      endpoint,
      operation,
      parts,
      siblings: [
        { endpoint, method: "GET", path: "/x", segments: [] } as never,
        corsEntry("POST", "/x", { origins: ["https://other.example"] }),
        corsEntry("PUT", "/x", undefined),
      ],
    });
    expect(operation).toEqual({
      "x-kamski-cors": {
        allowHeaders: ["x-kamski-transport"],
        allowMethods: ["GET"],
        credentials: true,
        exposeHeaders: ["x-total-count"],
        maxAge: 600,
        origins: ["https://partner.example"],
      },
    });
    const headers = {
      "access-control-allow-credentials": header(
        "Present as true when the request Origin is declared, so the browser exposes the response to credentialed cross-origin code.",
      ),
      "access-control-allow-origin": header(
        "Present when the request Origin is declared for this endpoint; * only for a non-credentialed wildcard declaration, otherwise the exact allowed origin.",
      ),
      "access-control-expose-headers": header(
        "Response headers cross-origin code may read when the request Origin is declared.",
      ),
      vary: header("Includes Origin because the CORS headers depend on the request origin."),
    };
    expect(parts.get(200)?.[0]?.headers).toEqual(headers);
    expect(parts.get(403)).toEqual([
      {
        contentType: "application/json",
        description: "CORS origin is not declared for this endpoint",
        headers,
        schema: {
          properties: { error: { const: "cors_forbidden" } },
          required: ["error"],
          type: "object",
        },
      },
    ]);
  });

  it("omits credentials, expose and maxAge metadata when undeclared", () => {
    const operation: Record<string, unknown> = {},
      parts = partsOf();
    decorateCors({
      endpoint: corsEndpoint({ origins: ["https://partner.example"] }),
      operation,
      parts,
      siblings: [corsEntry("GET", "/x", { origins: ["https://partner.example"] })],
    });
    const policy = operation["x-kamski-cors"] as Record<string, unknown>;
    expect(Object.keys(policy).toSorted()).toEqual([
      "allowHeaders",
      "allowMethods",
      "credentials",
      "origins",
    ]);
    expect(Object.keys(parts.get(200)?.[0]?.headers ?? {}).toSorted()).toEqual([
      "access-control-allow-origin",
      "vary",
    ]);
  });
});

describe("cors origin overlap", () => {
  it("overlaps origins by wildcard or a shared origin only", () => {
    const partner = "https://partner.example",
      other = "https://other.example";
    expect(
      allowMethods(
        [partner],
        [
          ["GET", [partner]],
          ["POST", [other]],
        ],
      ),
    ).toEqual(["GET"]);
    expect(
      allowMethods(
        [partner, other],
        [
          ["GET", [partner, other]],
          ["POST", [partner]],
        ],
      ),
    ).toEqual(["GET", "POST"]);
    expect(
      allowMethods(
        ["*"],
        [
          ["GET", ["*"]],
          ["POST", [other]],
        ],
      ),
    ).toEqual(["GET", "POST"]);
    expect(
      allowMethods(
        [partner],
        [
          ["GET", [partner]],
          ["POST", ["*"]],
        ],
      ),
    ).toEqual(["GET", "POST"]);
    expect(
      allowMethods(
        [""],
        [
          ["GET", [""]],
          ["POST", [other]],
        ],
      ),
    ).toEqual(["GET"]);
    expect(
      allowMethods(
        [partner],
        [
          ["GET", [partner]],
          ["POST", [""]],
        ],
      ),
    ).toEqual(["GET"]);
  });

  it("scopes allowMethods and preflight to the same path", () => {
    const get = defineEndpoint(
        {
          auth: "public",
          cors: { origins: ["https://partner.example"] },
          method: "GET",
          output: v.object({ ok: v.boolean() }),
          path: "/a",
        },
        () => ({ ok: true }),
      ),
      post = defineEndpoint(
        {
          auth: "public",
          cors: { origins: ["https://partner.example"] },
          invalidates: [],
          method: "POST",
          output: v.object({ ok: v.boolean() }),
          path: "/b",
        },
        () => ({ ok: true }),
      ),
      doc = generateOpenApi([entryOf(get), entryOf(post)], { title: "T", version: "0" }) as {
        paths: Record<
          string,
          Record<
            string,
            {
              parameters?: { schema: unknown }[];
              "x-kamski-cors"?: { allowMethods: unknown };
            }
          >
        >;
      };
    expect(doc.paths["/a"]?.get?.["x-kamski-cors"]?.allowMethods).toEqual(["GET"]);
    expect(doc.paths["/a"]?.options?.parameters?.[1]?.schema).toEqual({
      enum: ["GET"],
      type: "string",
    });
    expect(doc.paths["/b"]?.options?.parameters?.[1]?.schema).toEqual({
      enum: ["POST"],
      type: "string",
    });
  });
});

describe("cors preflight operation", () => {
  it("writes the exact preflight operation", () => {
    const operation = corsPreflightOperation([
      corsEntry("GET", "/x", {
        credentials: true,
        exposeHeaders: ["x-total-count"],
        maxAge: 600,
        origins: ["https://partner.example"],
      }),
      corsEntry("POST", "/x", { origins: ["https://other.example"] }),
    ]);
    const vary = header(
      "Origin, Access-Control-Request-Method, and Access-Control-Request-Headers.",
    );
    expect(operation).toEqual({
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
          schema: { enum: ["GET", "POST"], type: "string" },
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
            "application/json": {
              schema: {
                properties: { error: { const: "cors_forbidden" } },
                required: ["error"],
                type: "object",
              },
            },
          },
          description: "Preflight origin, method, or header is not declared",
          headers: { vary },
        },
      },
      "x-kamski-cors-preflight": [
        {
          allowHeaders: ["x-kamski-transport"],
          allowMethods: ["GET"],
          credentials: true,
          exposeHeaders: ["x-total-count"],
          maxAge: 600,
          method: "GET",
          origins: ["https://partner.example"],
        },
        {
          allowHeaders: ["x-kamski-transport"],
          allowMethods: ["POST"],
          credentials: false,
          method: "POST",
          origins: ["https://other.example"],
        },
      ],
    });
    const policies = operation?.["x-kamski-cors-preflight"] as Record<string, unknown>[];
    expect(Object.keys(policies[1] ?? {}).toSorted()).toEqual([
      "allowHeaders",
      "allowMethods",
      "credentials",
      "method",
      "origins",
    ]);
  });

  it("applies preflight operations per path key", () => {
    const paths: Record<string, Record<string, unknown>> = { "/a": {}, "/b": {} };
    applyCorsPreflightOperations(paths, [
      corsEntry("GET", "/a", { origins: ["https://partner.example"] }),
      corsEntry("POST", "/b", { origins: ["https://partner.example"] }),
    ]);
    const optionsA = paths["/a"]?.options as Record<string, unknown>,
      optionsB = paths["/b"]?.options as Record<string, unknown>;
    expect((optionsA.parameters as Record<string, unknown>[])[1]?.schema).toEqual({
      enum: ["GET"],
      type: "string",
    });
    expect((optionsB.parameters as Record<string, unknown>[])[1]?.schema).toEqual({
      enum: ["POST"],
      type: "string",
    });
  });
});
