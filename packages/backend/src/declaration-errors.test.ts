import { createMemoryRateLimitStore } from "@kamski-js/stores";
import { v } from "@kamski-js/validation";
import { describe, it } from "vite-plus/test";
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
