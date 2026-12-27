import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { markWorkersRuntime, resetStoreScopeGuard } from "@kamski-js/core/internal";
import { createDispatcher, defineEndpoint, noContent } from "./index.ts";
import { entryOf } from "./dispatch.test-helpers.ts";
import { readWebhookBodyValue } from "./endpoints/body.ts";
import { declarationState } from "./endpoints/declaration-state.ts";
import { declaredResponse } from "./endpoints/declared-response.ts";
import { dispatchIndexFor } from "./endpoints/dispatch-index.ts";
import { resolveRequirements } from "./endpoints/dispatch-shared.ts";
import { assertRateLimitDeclarations, prepareRateLimit } from "./endpoints/rate-limit.ts";
import { formatSseEvent } from "./sse.ts";

const okOutput = v.object({ ok: v.boolean() });

function webhookRequest(body: string, headers: Record<string, string>): Request {
  return new Request("http://localhost/hook", { body, headers, method: "POST" });
}

function fakeEndpoint(extra: Record<string, unknown> = {}): never {
  return {
    access: { kind: "public" },
    input: {},
    output: okOutput,
    segments: [],
    webhook: undefined,
    ...extra,
  } as never;
}

describe("webhook body reading", () => {
  it("collects repeated form fields into one array in order", async () => {
    const schema = v.object({ a: v.array(v.string()) });
    const outcome = await readWebhookBodyValue(
      schema,
      webhookRequest("a=1&a=2&a=3", {
        "content-type": "application/x-www-form-urlencoded",
        "x-signature": "sig",
      }),
      {
        arrayKeys: new Set(),
        ctx: {},
        maxBodyBytes: 1024,
        notifyVerifyError: () => undefined,
        webhook: {
          contentType: "application/x-www-form-urlencoded",
          signatureHeader: "x-signature",
          verify: async () => true,
        },
      },
    );
    expect(outcome.value).toEqual({ a: ["1", "2", "3"] });
    expect(outcome.issues).toEqual([]);
  });

  it("accepts a body of exactly the byte limit", async () => {
    const outcome = await readWebhookBodyValue(
      v.string(),
      webhookRequest("12345", { "content-type": "text/plain", "x-signature": "sig" }),
      {
        arrayKeys: new Set(),
        ctx: {},
        maxBodyBytes: 5,
        notifyVerifyError: () => undefined,
        webhook: {
          contentType: "text/plain",
          signatureHeader: "x-signature",
          verify: async () => true,
        },
      },
    );
    expect(outcome.value).toBe("12345");
  });

  it("refuses an empty signature without calling verify", async () => {
    let calls = 0;
    const outcome = await readWebhookBodyValue(
      v.string(),
      webhookRequest("hello", { "content-type": "text/plain", "x-signature": "" }),
      {
        arrayKeys: new Set(),
        ctx: {},
        maxBodyBytes: 1024,
        notifyVerifyError: () => undefined,
        webhook: {
          contentType: "text/plain",
          signatureHeader: "x-signature",
          verify: () => {
            calls += 1;
            return true;
          },
        },
      },
    );
    expect(outcome.response?.status).toBe(400);
    expect(await outcome.response?.json()).toEqual({ error: "webhook_signature_invalid" });
    expect(calls).toBe(0);
  });
});

describe("declaration state", () => {
  it("caches the state per endpoint and reports declared header names", () => {
    const endpoint = fakeEndpoint();
    expect(declarationState(endpoint)).toBe(declarationState(endpoint));
    expect(declarationState(endpoint).headerNames).toEqual([]);
    const headed = fakeEndpoint({
      input: { headers: v.object({ "x-key": v.string() }) },
    });
    expect(declarationState(headed).headerNames).toEqual(["x-key"]);
  });

  it("reports whether any requirement has dependencies", () => {
    const base = { dependsOn: [], name: "base" },
      plain = fakeEndpoint({ access: { kind: "required", requires: [base] } }),
      dependent = fakeEndpoint({
        access: {
          kind: "required",
          requires: [base, { dependsOn: [base], name: "dependent" }],
        },
      });
    expect(declarationState(plain).hasDeps).toBe(false);
    expect(declarationState(dependent).hasDeps).toBe(true);
  });

  it("collects form array fields only for form webhooks", () => {
    const body = v.object({ name: v.string(), tag: v.array(v.string()) }),
      form = fakeEndpoint({
        input: { body },
        webhook: { contentType: "application/x-www-form-urlencoded" },
      }),
      json = fakeEndpoint({
        input: { body },
        webhook: { contentType: "application/json" },
      }),
      plain = fakeEndpoint({ input: { body } });
    expect([...declarationState(form).bodyArrayKeys]).toEqual(["tag"]);
    expect([...declarationState(json).bodyArrayKeys]).toEqual([]);
    expect([...declarationState(plain).bodyArrayKeys]).toEqual([]);
  });
});

describe("declared response checking", () => {
  it("allows set-cookie on a no-content response", async () => {
    const endpoint = {
        errors: {},
        output: noContent(),
        responseHeaders: {},
        status: 204,
      } as never,
      response = await declaredResponse(
        endpoint,
        new Response(null, { headers: { "set-cookie": "session=abc" }, status: 204 }),
        { outputSchema: null, rawEssences: [] },
      );
    expect(response.status).toBe(204);
  });

  it("answers a validation failure when a no-content body cannot be read", async () => {
    const endpoint = {
        errors: {},
        output: noContent(),
        responseHeaders: {},
        status: 200,
      } as never,
      stream = new ReadableStream<Uint8Array>({
        pull: (controller) => {
          controller.error(new Error("stream failed"));
        },
      }),
      response = await declaredResponse(
        endpoint,
        new Response(stream, { headers: { "content-type": "text/plain" }, status: 200 }),
        { outputSchema: null, rawEssences: [] },
      );
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "response_validation_failed" });
  });
});

describe("dispatch internals", () => {
  it("caches the dispatch index per route table", () => {
    const routes: never[] = [];
    expect(dispatchIndexFor(routes)).toBe(dispatchIndexFor(routes));
  });

  it("resolves public endpoints to no values", async () => {
    const entry = { endpoint: { access: { kind: "public" } } } as never;
    await expect(
      resolveRequirements({
        ctx: {},
        entry,
        freshEmptyDeps: false,
        request: new Request("http://localhost/"),
        trackDeps: false,
      }),
    ).resolves.toEqual({ values: [] });
  });

  it("hands an empty dependency list when dependency tracking is off", async () => {
    const seen: unknown[] = [],
      other = { dependsOn: [], name: "other" },
      req = {
        dependsOn: [other],
        name: "req",
        resolve: async (_request: Request, _ctx: unknown, deps: readonly unknown[]) => {
          seen.push(deps);
          return { ok: true as const, value: 1 };
        },
      },
      entry = { endpoint: { access: { kind: "required", requires: [req] } } } as never;
    await expect(
      resolveRequirements({
        ctx: {},
        entry,
        freshEmptyDeps: false,
        request: new Request("http://localhost/"),
        trackDeps: false,
      }),
    ).resolves.toEqual({ values: [1] });
    expect(seen).toEqual([[]]);
  });

  it("shares one frozen empty dependency list across requirements", async () => {
    const seen: (readonly unknown[])[] = [],
      fake = (name: string, dependsOn: unknown[] = []): never =>
        ({
          dependsOn,
          name,
          resolve: async (_request: Request, _ctx: unknown, deps: readonly unknown[]) => {
            seen.push(deps);
            return { ok: true as const, value: true };
          },
        }) as never,
      base = fake("base"),
      endpoint = defineEndpoint(
        {
          auth: { requires: [base, fake("first"), fake("second"), fake("dependent", [base])] },
          method: "GET",
          output: okOutput,
          path: "/guarded",
        } as never,
        () => ({ ok: true }),
      ),
      dispatch = createDispatcher([entryOf(endpoint)], {});
    expect((await dispatch(new Request("http://localhost/guarded"))).status).toBe(200);
    expect(seen).toHaveLength(4);
    expect(seen[1]).toEqual([]);
    expect(seen[1]).toBe(seen[2]);
    expect(Object.isFrozen(seen[1])).toBe(true);
    expect(seen[3]).toEqual([true]);
  });

  it("assigns no request id when no hooks are declared", async () => {
    const endpoint = defineEndpoint(
        { auth: "public", method: "GET", output: okOutput, path: "/plain" },
        () => ({ ok: true }),
      ),
      dispatch = createDispatcher([entryOf(endpoint)], {}),
      response = await dispatch(new Request("http://localhost/plain"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-request-id")).toBeNull();
  });

  it("names maxBodyBytes when the dispatch limit is invalid", () => {
    expect(() => createDispatcher([], null, { maxBodyBytes: 0 })).toThrow(
      "maxBodyBytes must be a positive integer",
    );
    expect(() => createDispatcher([], null, { maxBodyBytes: 1.5 })).toThrow(
      "maxBodyBytes must be a positive integer",
    );
  });
});

describe("rate limit store registration", () => {
  it("registers the store under the rateLimits label", async () => {
    resetStoreScopeGuard();
    try {
      const store = {
          consume: async () => ({ allowed: true, remaining: 1, resetAt: null, retryAfterMs: 0 }),
          peek: async () => ({ allowed: true, remaining: 1, resetAt: null, retryAfterMs: 0 }),
          record: async () => undefined,
          reset: async () => undefined,
          scope: "process",
        },
        declared = assertRateLimitDeclarations(
          [{ key: () => "k", limit: 5, store, windowSeconds: 60 }],
          "endpoint POST /x",
        );
      const rateLimit = declared?.[0];
      if (rateLimit === undefined) {
        throw new Error("declaration must resolve");
      }
      await prepareRateLimit({
        context: "endpoint POST /x",
        ctx: {},
        input: { body: undefined, headers: {}, params: {}, query: {} },
        rateLimit,
        request: new Request("http://localhost/x", { method: "POST" }),
        resolved: [],
      });
      expect(() => {
        markWorkersRuntime();
      }).toThrow('endpoint POST /x rateLimits[0] uses a rate limit store with scope "process"');
    } finally {
      resetStoreScopeGuard();
    }
  });
});

describe("sse event formatting", () => {
  it("splits data on line breaks only", () => {
    expect(formatSseEvent({ data: "hello" })).toBe("data: hello\n\n");
    expect(formatSseEvent({ data: "\n" })).toBe("data: \ndata: \n\n");
    expect(formatSseEvent({ data: "a\r\nb\rc" })).toBe("data: a\ndata: b\ndata: c\n\n");
  });
});
