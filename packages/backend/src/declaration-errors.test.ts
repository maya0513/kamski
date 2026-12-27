import { createMemoryRateLimitStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import { describe, expect, it } from "vite-plus/test";
import {
  expectPlainError,
  expectTypeError,
} from "../../../scripts/test-helpers/declaration-errors.ts";
import { defineEndpoint, defineRequirement } from "./index.ts";
import { routeTableData } from "./routing/route-table.ts";

const okOutput = v.object({ ok: v.boolean() });
const errorOutput = v.object({ error: v.string() });

function declare(extra: Record<string, unknown>): () => unknown {
  return () =>
    defineEndpoint(
      { auth: "public", method: "GET", output: okOutput, path: "/x", ...extra } as never,
      async () => ({ ok: true }),
    );
}

describe("declaration error kinds", () => {
  it("raises TypeError for wrong types and Error for wrong values", () => {
    expectTypeError(
      declare({
        errors: { 404: { description: 42, schema: errorOutput } },
      }),
    );
    expectPlainError(
      declare({
        errors: { 404: { description: "", schema: errorOutput } },
      }),
    );
    const requirement = defineRequirement("bad", async () => ({ ok: true as const, value: 1 }), {
      openapi: { description: 42 },
    } as never);
    expectTypeError(() =>
      defineEndpoint(
        { auth: { requires: [requirement] }, method: "GET", output: okOutput, path: "/bad" },
        async () => ({ ok: true }),
      ),
    );
    expectTypeError(
      declare({
        rateLimits: [{ store: createMemoryRateLimitStore(), limit: "2", windowSeconds: 60 }],
      }),
    );
    expectPlainError(
      declare({
        rateLimits: [{ store: createMemoryRateLimitStore(), limit: 0, windowSeconds: 60 }],
      }),
    );
    expectTypeError(
      declare({
        rateLimits: [{ store: createMemoryRateLimitStore(), limit: 2, windowSeconds: "60" }],
      }),
    );
    expectTypeError(
      declare({
        rateLimits: [{ store: createMemoryRateLimitStore(), key: 42, limit: 2, windowSeconds: 60 }],
      }),
    );
    expectPlainError(
      declare({
        rateLimits: [
          {
            store: createMemoryRateLimitStore(),
            key: "user",
            limit: 2,
            windowSeconds: 60,
          },
        ],
      }),
    );
    expectTypeError(
      declare({
        rateLimits: [
          {
            store: createMemoryRateLimitStore(),
            count: 42,
            key: "ip",
            onMissingIp: "reject" as const,
            limit: 2,
            windowSeconds: 60,
          },
        ],
      }),
    );
    expectPlainError(
      declare({
        rateLimits: [
          {
            store: createMemoryRateLimitStore(),
            count: "hits",
            key: "ip",
            onMissingIp: "reject" as const,
            limit: 2,
            windowSeconds: 60,
          },
        ],
      }),
    );
  });

  it("raises TypeError when route params are not an object schema", () => {
    const endpoint = defineEndpoint(
      {
        auth: "public",
        input: { params: v.object({ id: v.string() }) },
        method: "GET",
        output: okOutput,
        path: "/users/[id]",
      },
      async () => ({ ok: true }),
    );
    const forged = {
      ...endpoint,
      input: { params: v.string() },
    };
    expectTypeError(() => routeTableData([{ endpoint: forged, file: "users/[id].ts" }]));
  });
});

function declareParams(path: string, params: unknown): () => unknown {
  return () =>
    defineEndpoint(
      { auth: "public", input: { params }, method: "GET", output: okOutput, path } as never,
      async () => ({ ok: true }),
    );
}

describe("params declaration shapes", () => {
  const restSegments = v.array(v.string()),
    numberSegments = v.array(v.number()),
    optionalSegments = v.optional(restSegments),
    optionalString = v.optional(v.string());
  it("rejects a rest param that is not an array of segment strings", () => {
    const stringPath = v.object({ path: v.string() });
    expect(declareParams("/files/[...path]", stringPath)).toThrow(
      "must declare input.params.path as an array of segment strings for the rest segment [...path]",
    );
    expect(declareParams("/files/[...path]", v.object({ path: optionalSegments }))).toThrow(
      "must declare input.params.path as an array of segment strings",
    );
    expect(declareParams("/files/[...path]", v.object({ path: numberSegments }))).toThrow(
      "must declare input.params.path as an array of string-like segment schemas for the rest segment [...path]",
    );
    const objectSegments = v.array(v.object({ name: v.string() }));
    expect(declareParams("/files/[...path]", v.object({ path: objectSegments }))).toThrow(
      "array of string-like segment schemas",
    );
    const optionalElements = v.array(optionalString);
    expect(declareParams("/files/[...path]", v.object({ path: optionalElements }))).toThrow(
      "array of string-like segment schemas",
    );
  });

  it("rejects a path param that is not one segment string", () => {
    expect(declareParams("/users/[id]", v.object({ id: restSegments }))).toThrow(
      "must declare input.params.id as a string-like schema for the path segment [id]",
    );
    const numberId = v.object({ id: v.number() });
    expect(declareParams("/users/[id]", numberId)).toThrow(
      "must declare input.params.id as a string-like schema",
    );
    const booleanId = v.object({ id: v.boolean() });
    expect(declareParams("/users/[id]", booleanId)).toThrow("string-like schema");
    const mixed = v.union([v.string(), v.number()]);
    expect(declareParams("/users/[id]", v.object({ id: mixed }))).toThrow("string-like schema");
    const nested = v.object({ name: v.string() });
    expect(declareParams("/users/[id]", v.object({ id: nested }))).toThrow("string-like schema");
  });

  it("accepts string-like params and rest segment schemas", () => {
    const coercedSegments = v.array(v.coerce.number()),
      literalSegments = v.array(v.literal("fixed")),
      unionSegments = v.array(v.union([v.string(), v.coerce.boolean()]));
    for (const path of [restSegments, coercedSegments, literalSegments, unionSegments]) {
      expect(declareParams("/files/[...path]", v.object({ path }))).not.toThrow();
    }
    const ids = [
      v.string(),
      v.coerce.number(),
      v.coerce.boolean(),
      v.literal("fixed"),
      v.union([v.string(), v.literal("fixed")]),
      optionalString,
    ];
    for (const id of ids) {
      expect(declareParams("/users/[id]", v.object({ id }))).not.toThrow();
    }
  });
});
