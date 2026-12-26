import { describe, expect, expectTypeOf, it, vi } from "vite-plus/test";
import type { ApiCallInput } from "./client/api-client.ts";
import { makeCapturedClient } from "./api-client.test-helpers.ts";

const routes = [
  { idempotency: true, key: "POST /orders", method: "POST", path: "/orders" },
  { key: "POST /plain", method: "POST", path: "/plain" },
];

function headersOf(calls: { init: RequestInit }[], index: number): Record<string, string> {
  const call = calls[index];
  if (call === undefined) {
    throw new TypeError(`missing captured call ${index}`);
  }
  return call.init.headers as Record<string, string>;
}

describe("api client idempotency", () => {
  it("generates one key per logical operation", async () => {
    const { calls, client } = makeCapturedClient(routes);
    await client.request("POST /orders", { body: { item: "tote" } });
    await client.request("POST /orders", { body: { item: "tote" } });
    const first = headersOf(calls, 0)["idempotency-key"],
      second = headersOf(calls, 1)["idempotency-key"];
    expect(first).toMatch(/^[0-9a-f-]{36}$/u);
    expect(second).toMatch(/^[0-9a-f-]{36}$/u);
    expect(second).not.toBe(first);
  });

  it("sends the caller key so a retry reuses it", async () => {
    const { calls, client } = makeCapturedClient(routes);
    await client.request("POST /orders", { body: { item: "tote" }, idempotencyKey: "order-42" });
    await client.request("POST /orders", { body: { item: "tote" }, idempotencyKey: "order-42" });
    expect(headersOf(calls, 0)["idempotency-key"]).toBe("order-42");
    expect(headersOf(calls, 1)["idempotency-key"]).toBe("order-42");
  });

  it("keeps a caller-supplied header and normalizes its name", async () => {
    const { calls, client } = makeCapturedClient(routes);
    await client.request("POST /orders", {
      body: { item: "tote" },
      headers: { "Idempotency-Key": "from-header" },
    });
    const headers = headersOf(calls, 0);
    expect(headers["idempotency-key"]).toBe("from-header");
    expect(headers["Idempotency-Key"]).toBeUndefined();
  });

  it("rejects an invalid caller key before fetching", async () => {
    const { calls, client } = makeCapturedClient(routes);
    await expect(
      client.request("POST /orders", { body: { item: "tote" }, idempotencyKey: "has space" }),
    ).rejects.toThrow("idempotencyKey must be a non-empty string");
    await expect(
      client.request("POST /orders", { body: { item: "tote" }, idempotencyKey: 42 }),
    ).rejects.toThrow("idempotencyKey must be a non-empty string");
    expect(calls).toHaveLength(0);
  });

  it("rejects a key for an endpoint that does not declare idempotency", async () => {
    const { calls, client } = makeCapturedClient(routes);
    await expect(
      client.request("POST /plain", { body: { item: "tote" }, idempotencyKey: "order-42" }),
    ).rejects.toThrow("does not declare idempotency");
    await client.request("POST /plain", { body: { item: "tote" } });
    expect(headersOf(calls, 0)["idempotency-key"]).toBeUndefined();
  });

  it("names the fix when the environment cannot generate a key", async () => {
    const { client } = makeCapturedClient(routes);
    vi.stubGlobal("crypto", {});
    try {
      await expect(client.request("POST /orders", { body: { item: "tote" } })).rejects.toThrow(
        "crypto.randomUUID needs a secure context",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("types the key input only on idempotent endpoints", () => {
    interface Idempotent {
      readonly __types?: {
        input: {
          body: { readonly _output?: { item: string }; readonly _input?: { item: string } };
        };
        output: { id: string };
        errors: Record<never, never>;
        responseHeaders: Record<never, never>;
        idempotency: true;
      };
    }
    interface Plain {
      readonly __types?: {
        input: {
          body: { readonly _output?: { item: string }; readonly _input?: { item: string } };
        };
        output: { id: string };
        errors: Record<never, never>;
        responseHeaders: Record<never, never>;
        idempotency: false;
      };
    }
    expectTypeOf<ApiCallInput<Idempotent>>().toExtend<{ idempotencyKey?: string }>();
    expectTypeOf<ApiCallInput<Plain>>().not.toExtend<{ idempotencyKey?: string }>();
  });
});
