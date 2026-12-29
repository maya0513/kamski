import { describe, expect, it } from "vite-plus/test";
import { markWorkersRuntime, resetStoreScopeGuard } from "@kamski-js/core/internal";
import { runWithIdempotency } from "./dispatch.test-helpers.ts";

interface Recorded {
  completes: { body: string; headers: [string, string][]; status: number }[];
  releases: number;
}

interface HarnessOptions {
  declaredHeaderNames?: string[];
  idempotency?: Record<string, unknown> | null;
  invoke?(): Promise<Response>;
  rateLimits?: unknown;
  store?: Record<string, unknown>;
}

function harness(options: HarnessOptions = {}) {
  const recorded: Recorded = { completes: [], releases: 0 },
    store = options.store ?? {
      claim: async () => ({ kind: "claimed" as const }),
      complete: async (
        _key: string,
        _id: string,
        response: { body: string; headers: [string, string][]; status: number },
      ) => {
        recorded.completes.push(response);
      },
      peek: async () => null,
      release: async () => {
        recorded.releases += 1;
      },
      scope: "shared" as const,
    },
    declared =
      options.idempotency === null
        ? undefined
        : (options.idempotency ?? {
            maxStoredResponseBytes: 65_536,
            principal: async () => "user-1",
            retainCompletedMs: 1000,
            retainPendingMs: 1000,
            store,
          }),
    endpoint = {
      idempotency: declared,
      method: "POST",
      path: "/orders",
      rateLimits: options.rateLimits,
      status: 201,
    };
  return {
    recorded,
    run: async () =>
      runWithIdempotency({
        context: "endpoint POST /orders",
        ctx: {},
        declaredHeaderNames: options.declaredHeaderNames ?? [],
        endpoint: endpoint as never,
        input: { body: { item: "tote" }, headers: {}, params: {}, query: {} },
        invoke: async () =>
          options.invoke === undefined
            ? Response.json({ id: "order-1" }, { status: 201 })
            : options.invoke(),
        notifyStoreError: () => undefined,
        request: new Request("http://localhost/orders", {
          headers: { "idempotency-key": "key-1" },
          method: "POST",
        }),
        resolved: [],
      }),
  };
}

function declaration(store: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    maxStoredResponseBytes: 65_536,
    principal: async () => "user-1",
    retainCompletedMs: 1000,
    retainPendingMs: 1000,
    store,
    ...extra,
  };
}

function memoryStore(recorded: Recorded, scope: string): Record<string, unknown> {
  return {
    claim: async () => ({ kind: "claimed" as const }),
    complete: async (
      _key: string,
      _id: string,
      response: { body: string; headers: [string, string][]; status: number },
    ) => {
      recorded.completes.push(response);
    },
    peek: async () => null,
    release: async () => {
      recorded.releases += 1;
    },
    scope,
  };
}

describe("idempotency stored response", () => {
  it("stores only replayable headers", async () => {
    const { recorded, run } = harness({
      invoke: async () =>
        new Response('{"id":"order-1"}', {
          headers: {
            connection: "close",
            "content-length": "16",
            "content-type": "application/json",
            "idempotency-replayed": "true",
            "keep-alive": "timeout=5",
            "proxy-authenticate": "Basic",
            "proxy-authorization": "Basic secret",
            "set-cookie": "session=abc",
            te: "trailers",
            trailer: "x-checksum",
            "transfer-encoding": "chunked",
            upgrade: "websocket",
            "x-keep": "1",
          },
          status: 201,
        }),
    });
    const response = await run();
    expect(response.status).toBe(201);
    expect(recorded.completes).toEqual([
      {
        body: '{"id":"order-1"}',
        headers: [
          ["content-type", "application/json"],
          ["x-keep", "1"],
        ],
        status: 201,
      },
    ]);
    expect(recorded.releases).toBe(0);
  });

  it("stores a declared 429 with or without rate limits", async () => {
    const limited = harness({
      invoke: async () =>
        Response.json(
          { error: "rate_limited" },
          { headers: { "x-kamski-declared-error": "1" }, status: 429 },
        ),
      rateLimits: [{}],
    });
    await limited.run();
    expect(limited.recorded.completes).toHaveLength(1);
    expect(limited.recorded.completes[0]?.status).toBe(429);
    expect(limited.recorded.releases).toBe(0);

    const declared = harness({
      invoke: async () =>
        Response.json(
          { error: "busy" },
          { headers: { "x-kamski-declared-error": "1" }, status: 429 },
        ),
    });
    await declared.run();
    expect(declared.recorded.completes).toHaveLength(1);
    expect(declared.recorded.completes[0]?.status).toBe(429);
    expect(declared.recorded.releases).toBe(0);
  });
});

describe("idempotency principal and store resolution", () => {
  it("accepts an async principal of exactly 512 characters", async () => {
    const recorded: Recorded = { completes: [], releases: 0 },
      { run } = harness({
        idempotency: declaration(memoryStore(recorded, "shared"), {
          principal: async () => "u".repeat(512),
        }),
      });
    expect((await run()).status).toBe(201);
    expect(recorded.completes).toHaveLength(1);
  });

  it("refuses a principal longer than 512 characters", async () => {
    const recorded: Recorded = { completes: [], releases: 0 },
      { run } = harness({
        idempotency: declaration(memoryStore(recorded, "shared"), {
          principal: async () => "u".repeat(513),
        }),
      });
    await expect(run()).rejects.toThrow(
      "endpoint POST /orders idempotency.principal returned a value outside a non-empty string of at most 512 characters",
    );
  });

  it("registers a ctx-resolved store under the endpoint label", async () => {
    resetStoreScopeGuard();
    try {
      const recorded: Recorded = { completes: [], releases: 0 },
        { run } = harness({
          idempotency: declaration(() => memoryStore(recorded, "process")),
        });
      expect((await run()).status).toBe(201);
      expect(() => {
        markWorkersRuntime();
      }).toThrow(
        'endpoint POST /orders idempotency uses an endpoint idempotency store with scope "process"',
      );
    } finally {
      resetStoreScopeGuard();
    }
  });

  it("refuses an undeclared key unless the header is declared as input", async () => {
    let calls = 0;
    const invoke = async (): Promise<Response> => {
      calls += 1;
      return Response.json({ ok: true });
    };
    const undeclared = harness({
      declaredHeaderNames: ["x-other"],
      idempotency: null,
      invoke,
    });
    const refused = await undeclared.run();
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: "idempotency_key_not_declared" });
    expect(calls).toBe(0);

    const declared = harness({
      declaredHeaderNames: ["Idempotency-Key"],
      idempotency: null,
      invoke,
    });
    expect((await declared.run()).status).toBe(200);
    expect(calls).toBe(1);
  });
});

async function expectPendingUntil(
  run: () => Promise<Response>,
  release: () => void,
): Promise<void> {
  let settled = false;
  const pending = run().then((response) => {
    settled = true;
    return response;
  });
  await new Promise((resolvePromise) => {
    setTimeout(resolvePromise, 20);
  });
  expect(settled).toBe(false);
  release();
  expect((await pending).status).toBeGreaterThan(0);
  expect(settled).toBe(true);
}

function deferredStore(recorded: Recorded): {
  releaseGate(): void;
  store: Record<string, unknown>;
} {
  const gateState: { open(): void } = { open: () => undefined },
    gate = new Promise<void>((resolvePromise) => {
      gateState.open = resolvePromise;
    });
  return {
    releaseGate: () => {
      gateState.open();
    },
    store: {
      claim: async () => ({ kind: "claimed" as const }),
      complete: async () => {
        await gate;
        recorded.completes.push({ body: "", headers: [], status: 201 });
      },
      peek: async () => null,
      release: async () => {
        await gate;
        recorded.releases += 1;
      },
      scope: "shared",
    },
  };
}

describe("idempotency claim settlement timing", () => {
  it("waits for the release of a non-storable response", async () => {
    const recorded: Recorded = { completes: [], releases: 0 },
      deferred = deferredStore(recorded),
      { run } = harness({
        idempotency: declaration(deferred.store),
        invoke: async () => Response.json({ error: "boom" }, { status: 500 }),
      });
    await expectPendingUntil(run, () => {
      deferred.releaseGate();
    });
    expect(recorded.releases).toBe(1);
  });

  it("waits for the release of an oversized response", async () => {
    const recorded: Recorded = { completes: [], releases: 0 },
      deferred = deferredStore(recorded),
      { run } = harness({
        idempotency: declaration(deferred.store, { maxStoredResponseBytes: 2 }),
        invoke: async () => new Response("longer than two bytes", { status: 201 }),
      });
    await expectPendingUntil(run, () => {
      deferred.releaseGate();
    });
    expect(recorded.releases).toBe(1);
  });

  it("waits for the store to complete a stored response", async () => {
    const recorded: Recorded = { completes: [], releases: 0 },
      deferred = deferredStore(recorded),
      { run } = harness({ idempotency: declaration(deferred.store) });
    await expectPendingUntil(run, () => {
      deferred.releaseGate();
    });
    expect(recorded.completes).toHaveLength(1);
  });
});
