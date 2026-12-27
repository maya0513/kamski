import { describe, expect, it } from "vite-plus/test";
import { invokeWithIdempotency } from "./endpoints/idempotency.ts";

interface Claim {
  fingerprint: string;
  key: string;
}

function harness(body: unknown) {
  const claims: Claim[] = [],
    store = {
      claim: async (key: string, record: { fingerprint: string }) => {
        claims.push({ fingerprint: record.fingerprint, key });
        return { kind: "claimed" as const };
      },
      complete: async () => undefined,
      peek: async () => null,
      release: async () => undefined,
      scope: "shared" as const,
    },
    endpoint = {
      idempotency: {
        maxStoredResponseBytes: 65_536,
        principal: async () => "user-1",
        retainCompletedMs: 1000,
        retainPendingMs: 1000,
        store,
      },
      method: "POST",
      path: "/orders",
      rateLimits: undefined,
      status: 201,
    };
  return {
    claims,
    run: async () =>
      invokeWithIdempotency({
        context: "endpoint POST /orders",
        ctx: {},
        declaredHeaderNames: [],
        endpoint: endpoint as never,
        input: { body, headers: {}, params: {}, query: {} },
        invoke: async () => Response.json({ id: "order-1" }, { status: 201 }),
        notifyStoreError: () => undefined,
        request: new Request("http://localhost/orders", {
          headers: { "idempotency-key": "key-1" },
          method: "POST",
        }),
        resolved: [],
      }),
  };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function fingerprintOf(body: unknown): Promise<string> {
  const { claims, run } = harness(body);
  const response = await run();
  expect(response.status).toBe(201);
  expect(claims).toHaveLength(1);
  return claims[0]?.fingerprint ?? "";
}

async function expectedFingerprint(canonicalBody: string): Promise<string> {
  return sha256Hex(
    `{"body":${canonicalBody},"headers":{},"method":"POST","params":{},"path":"/orders","query":{}}`,
  );
}

describe("idempotency fingerprint canonical form", () => {
  it("encodes scalar validated values exactly", async () => {
    const cases: [unknown, string][] = [
      [null, "null"],
      [true, "true"],
      [false, "false"],
      [0, "0"],
      [-0, "0"],
      [1.5, "1.5"],
      ["text", '"text"'],
      [10n, '{"$bigint":"10"}'],
      [new Date("2026-12-27T00:00:00.000Z"), '{"$date":"2026-12-27T00:00:00.000Z"}'],
    ];
    await Promise.all(
      cases.map(async ([body, canonical]) => {
        expect(await fingerprintOf(body)).toBe(await expectedFingerprint(canonical));
      }),
    );
    expect(await fingerprintOf(undefined)).toBe(
      await sha256Hex('{"headers":{},"method":"POST","params":{},"path":"/orders","query":{}}'),
    );
  });

  it("encodes arrays, holes and sorted object keys exactly", async () => {
    const sparse: unknown[] = [1],
      shared = { x: 1 };
    sparse.length = 3;
    sparse[2] = 3;
    const cases: [unknown, string][] = [
      [[1, "a", true, null], '[1,"a",true,null]'],
      [[], "[]"],
      [[undefined], '[{"$undefined":true}]'],
      [sparse, '[1,{"$undefined":true},3]'],
      [{ a: 1, b: 2, c: undefined }, '{"a":1,"b":2}'],
      [{}, "{}"],
      [{ list: [{ x: 1 }, { y: [2, 3] }] }, '{"list":[{"x":1},{"y":[2,3]}]}'],
      [{ a: shared, b: shared }, '{"a":{"x":1},"b":{"x":1}}'],
      [[shared, shared], '[{"x":1},{"x":1}]'],
    ];
    await Promise.all(
      cases.map(async ([body, canonical]) => {
        expect(await fingerprintOf(body)).toBe(await expectedFingerprint(canonical));
      }),
    );
  });

  it("scopes the store key to method, path, principal and key", async () => {
    const { claims, run } = harness({ item: "tote" });
    await run();
    expect(claims[0]?.key).toBe(
      await sha256Hex("endpoint\u0000POST /orders\u0000user-1\u0000key-1"),
    );
  });
});

describe("idempotency fingerprint refusals", () => {
  const prefix = "endpoint POST /orders idempotency fingerprint cannot encode input at ";
  const suffix = ", so declare input schemas whose validated output is JSON data";

  it("names the path and reason for unencodable values", async () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    const cases: [unknown, string][] = [
      [{ qty: Number.NaN }, "input.body.qty: the validated value is not a finite number"],
      [
        { qty: Number.POSITIVE_INFINITY },
        "input.body.qty: the validated value is not a finite number",
      ],
      [{ at: new Date(Number.NaN) }, "input.body.at: the validated value is an invalid date"],
      [
        { fn: () => undefined },
        "input.body.fn: the validated value is not null, a boolean, a finite number, a string, an array, or a plain object",
      ],
      [
        [1, Symbol("s")],
        "input.body[1]: the validated value is not null, a boolean, a finite number, a string, an array, or a plain object",
      ],
      [
        () => undefined,
        "input.body: the validated value is not null, a boolean, a finite number, a string, an array, or a plain object",
      ],
      [circular, "input.body.self: the validated value is circular"],
      [new Map(), "input.body: the validated value is not a plain object"],
    ];
    await Promise.all(
      cases.map(async ([body, detail]) => {
        await expect(harness(body).run()).rejects.toThrow(`${prefix}${detail}${suffix}`);
      }),
    );
  });
});
