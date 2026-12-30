import { describe, expect, it, vi } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import {
  createDispatcher,
  createMemoryEndpointIdempotencyStore,
  defineEndpoint,
  json,
  type EndpointIdempotencyStore,
} from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";

const schema = v.object({ ok: v.boolean() });

function gate(): { promise: Promise<void>; release(): void } {
  const state: { release(): void } = { release: () => undefined };
  const promise = new Promise<void>((resolve) => {
    state.release = resolve;
  });
  return {
    promise,
    release: () => {
      state.release();
    },
  };
}

async function tick(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe("explicit OPTIONS revealed by the timeout fix", () => {
  it("routes a preflight-shaped request to the explicit OPTIONS endpoint", async () => {
    const cors = { origins: ["https://partner.example"] };
    const get = defineEndpoint(
      { auth: "public", cors, method: "GET", output: schema, path: "/api/plain" },
      async () => ({ ok: true }),
    );
    const options = defineEndpoint(
      {
        auth: "public",
        method: "OPTIONS",
        output: schema,
        path: "/api/plain",
        status: 202,
      },
      async () => ({ ok: true }),
    );
    const dispatch = createDispatcher([entryOf(get), entryOf(options)], null);
    const response = await dispatch(
      new Request("http://localhost/api/plain", {
        headers: {
          "access-control-request-method": "GET",
          origin: "https://partner.example",
        },
        method: "OPTIONS",
      }),
    );
    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({ ok: true });
  });
});

describe("unsupported media type revealed by the timeout fix", () => {
  it("answers 415 only when a body is declared", async () => {
    const withBody = defineEndpoint(
      {
        auth: "public",
        input: { body: v.object({ text: v.string() }) },
        invalidates: [],
        method: "POST",
        output: schema,
        path: "/body",
      },
      async () => ({ ok: true }),
    );
    const withoutBody = defineEndpoint(
      { auth: "public", method: "POST", invalidates: [], output: schema, path: "/nobody" },
      async () => ({ ok: true }),
    );
    const dispatch = createDispatcher([entryOf(withBody), entryOf(withoutBody)], null);
    const refused = await dispatch(
      new Request("http://localhost/body", {
        body: "hello",
        headers: { "content-type": "text/plain" },
        method: "POST",
      }),
    );
    expect(refused.status).toBe(415);
    await expect(refused.json()).resolves.toEqual({ error: "unsupported_media_type" });
    const accepted = await dispatch(
      new Request("http://localhost/nobody", {
        body: "hello",
        headers: { "content-type": "text/plain" },
        method: "POST",
      }),
    );
    expect(accepted.status).toBe(200);
    await expect(accepted.json()).resolves.toEqual({ ok: true });
  });
});

function idempotentEndpoint(
  store: EndpointIdempotencyStore,
  handler: () => unknown,
): ReturnType<typeof defineEndpoint> {
  return defineEndpoint(
    {
      auth: "public",
      idempotency: {
        maxStoredResponseBytes: 65_536,
        principal: () => "user-1",
        retainCompletedMs: 86_400_000,
        retainPendingMs: 60_000,
        store: () => store,
      },
      input: { body: v.object({ item: v.string() }) },
      invalidates: [],
      method: "POST",
      output: v.object({ id: v.string() }),
      path: "/orders",
      status: 201,
    },
    handler as never,
  );
}

function orderRequest(): Request {
  return new Request("http://localhost/orders", {
    body: JSON.stringify({ item: "tote" }),
    headers: { "content-type": "application/json", "idempotency-key": "key-1" },
    method: "POST",
  });
}

describe("awaited settling revealed by the timeout fix", () => {
  it("waits for failure recording before answering", async () => {
    const held = gate();
    let recording = false;
    const store = {
      scope: "process" as const,
      consume: async () => ({ allowed: true, remaining: 1, resetAt: null, retryAfterMs: 0 }),
      peek: async () => ({ allowed: true, remaining: 1, resetAt: null, retryAfterMs: 0 }),
      record: async (): Promise<void> => {
        recording = true;
        await held.promise;
      },
      reset: async (): Promise<void> => undefined,
    };
    const endpoint = defineEndpoint(
      {
        auth: "public",
        errors: { 401: v.object({ error: v.literal("invalid_credentials") }) },
        invalidates: [],
        method: "POST",
        output: schema,
        path: "/attempt",
        rateLimits: [
          {
            count: "failures" as const,
            key: () => "k",
            limit: 5,
            store,
            windowSeconds: 60,
          },
        ],
      },
      async () => json(401, { error: "invalid_credentials" }),
    );
    const dispatch = createDispatcher([entryOf(endpoint)], null);
    let settled = false;
    const pending = dispatch(new Request("http://localhost/attempt", { method: "POST" })).then(
      (response) => {
        settled = true;
        return response;
      },
    );
    await vi.waitFor(() => {
      expect(recording).toBe(true);
    });
    await tick();
    expect(settled).toBe(false);
    held.release();
    const response = await pending;
    expect(settled).toBe(true);
    expect(response.status).toBe(401);
  });

  it("waits for idempotency completion before answering", async () => {
    const held = gate();
    let completing = false;
    const inner = createMemoryEndpointIdempotencyStore();
    const store: EndpointIdempotencyStore = {
      ...inner,
      complete: async (...args) => {
        completing = true;
        await held.promise;
        await inner.complete(...args);
      },
    };
    const endpoint = idempotentEndpoint(store, async () => ({ id: "order-1" }));
    const dispatch = createDispatcher([entryOf(endpoint)], null);
    let settled = false;
    const pending = dispatch(orderRequest()).then((response) => {
      settled = true;
      return response;
    });
    await vi.waitFor(() => {
      expect(completing).toBe(true);
    });
    await tick();
    expect(settled).toBe(false);
    held.release();
    const response = await pending;
    expect(settled).toBe(true);
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({ id: "order-1" });
  });

  it("waits for idempotency release after a handler failure", async () => {
    const held = gate();
    let releasing = false;
    const inner = createMemoryEndpointIdempotencyStore();
    const store: EndpointIdempotencyStore = {
      ...inner,
      release: async (...args) => {
        releasing = true;
        await held.promise;
        await inner.release(...args);
      },
    };
    const endpoint = idempotentEndpoint(store, async () => {
      throw new Error("handler failed");
    });
    const dispatch = createDispatcher([entryOf(endpoint)], null);
    let settled = false;
    const pending = dispatch(orderRequest()).then((response) => {
      settled = true;
      return response;
    });
    await vi.waitFor(() => {
      expect(releasing).toBe(true);
    });
    await tick();
    expect(settled).toBe(false);
    held.release();
    const response = await pending;
    expect(settled).toBe(true);
    expect(response.status).toBe(500);
  });
});
