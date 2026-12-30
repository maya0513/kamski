import { describe, expect, it } from "vite-plus/test";
import { createMemoryEndpointIdempotencyStore, defineEndpoint, generateOpenApi } from "./index.ts";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";

const endpoint = defineEndpoint(
  {
    auth: "public",
    errors: {
      409: v.object({ error: v.literal("insufficient_stock"), slug: v.string() }),
    },
    idempotency: {
      maxStoredResponseBytes: 65_536,
      principal: () => "user-1",
      retainCompletedMs: 86_400_000,
      retainPendingMs: 60_000,
      store: createMemoryEndpointIdempotencyStore(),
    },
    input: { body: v.object({ item: v.string() }) },
    invalidates: [],
    method: "POST",
    output: v.object({ id: v.string() }),
    path: "/orders",
    status: 201,
  },
  async () => ({ id: "order-1" }),
);

interface Operation {
  parameters?: Record<string, unknown>[];
  responses: Record<
    string,
    {
      content?: Record<string, { schema?: Record<string, unknown> }>;
      description: string;
      headers?: Record<string, unknown>;
    }
  >;
  "x-kamski-idempotency"?: Record<string, unknown>;
}

function operationOf(): Operation {
  const document = generateOpenApi([entryOf(endpoint)], { title: "Shop", version: "1" }),
    paths = document.paths as Record<string, Record<string, Operation>>;
  const operation = paths["/orders"]?.post;
  if (operation === undefined) {
    throw new Error("missing /orders operation");
  }
  return operation;
}

describe("openapi idempotency", () => {
  it("declares the required header parameter and the retention policy", () => {
    const operation = operationOf();
    expect(operation["x-kamski-idempotency"]).toEqual({
      maxStoredResponseBytes: 65_536,
      retainCompletedMs: 86_400_000,
      retainPendingMs: 60_000,
    });
    const parameter = operation.parameters?.find((entry) => entry.name === "idempotency-key");
    expect(parameter).toMatchObject({
      in: "header",
      required: true,
      schema: { maxLength: 512, pattern: "^[!-~]+$", type: "string" },
    });
    expect(String(parameter?.description)).toContain("scoped to the authenticated principal");
  });

  it("documents the 400, 409, and 422 idempotency responses beside declared errors", () => {
    const operation = operationOf();
    expect(Object.keys(operation.responses)).toEqual(
      expect.arrayContaining(["201", "400", "409", "422"]),
    );
    const conflict = operation.responses["409"];
    expect(conflict?.description).toContain("still in progress");
    expect(JSON.stringify(conflict?.content)).toContain("insufficient_stock");
    expect(JSON.stringify(conflict?.content)).toContain("idempotency_in_progress");
    expect(JSON.stringify(operation.responses["400"]?.content)).toContain(
      "idempotency_key_required",
    );
    expect(JSON.stringify(operation.responses["422"]?.content)).toContain("idempotency_key_reused");
  });

  it("marks replayable responses with the replay header", () => {
    const operation = operationOf();
    for (const status of ["201", "400", "409", "422"]) {
      expect(operation.responses[status]?.headers?.["idempotency-replayed"]).toMatchObject({
        required: false,
        schema: { const: "true", type: "string" },
      });
    }
    expect(operation.responses["404"]?.headers?.["idempotency-replayed"]).toBeUndefined();
    expect(operation.responses["500"]?.headers?.["idempotency-replayed"]).toBeUndefined();
  });

  it("leaves endpoints without the declaration untouched", () => {
    const plain = defineEndpoint(
        {
          auth: "public",
          invalidates: [],
          method: "POST",
          output: v.object({ id: v.string() }),
          path: "/plain",
        },
        async () => ({ id: "order-1" }),
      ),
      document = generateOpenApi([entryOf(plain)], { title: "Shop", version: "1" }),
      paths = document.paths as Record<string, Record<string, Operation>>,
      operation = paths["/plain"]?.post;
    expect(operation?.["x-kamski-idempotency"]).toBeUndefined();
    expect(operation?.parameters).toBeUndefined();
    expect(Object.keys(operation?.responses ?? {})).not.toContain("422");
  });

  it("rejects declaring the replay response header beside idempotency", () => {
    expect(() =>
      defineEndpoint(
        {
          auth: "public",
          idempotency: {
            maxStoredResponseBytes: 65_536,
            principal: () => "user-1",
            retainCompletedMs: 86_400_000,
            retainPendingMs: 60_000,
            store: createMemoryEndpointIdempotencyStore(),
          },
          method: "POST",
          output: v.object({ id: v.string() }),
          path: "/orders",
          responseHeaders: { "Idempotency-Replayed": { required: false } },
        } as never,
        (async () => ({ id: "order-1" })) as never,
      ),
    ).toThrow("also declares the idempotency-replayed response header");
  });
});
