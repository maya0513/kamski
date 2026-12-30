import { describe, expect, it } from "vite-plus/test";
import { createDispatcher, defineEndpoint, raw, type Endpoint } from "./index.ts";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";
import { readWebhookBodyValue } from "./endpoints/body.ts";

interface Seen {
  ctx: unknown;
  headers: Headers;
  rawBody: Uint8Array;
  signature: string;
}

const querySchema = v.object({ source: v.optional(v.string()) });

function jsonEndpoint(
  verify: (args: Seen) => unknown,
  handler: (body: { amount: number; event: string }) => unknown = (body) => ({
    amount: body.amount,
    event: body.event,
  }),
): Endpoint {
  return defineEndpoint(
    {
      auth: "public",
      input: {
        body: v.object({ amount: v.number(), event: v.string() }),
        query: querySchema,
      },
      invalidates: [],
      method: "POST",
      output: v.object({ amount: v.number(), event: v.string() }),
      path: "/webhooks/payment",
      webhook: {
        contentType: "application/json",
        signatureHeader: "x-signature",
        verify: verify as never,
      },
    },
    async (input) => handler(input.body) as never,
  );
}

function dispatchOf(
  endpoint: Endpoint,
  options: { ctx?: unknown; hooks?: never; maxBodyBytes?: number } = {},
): (request: Request) => Promise<Response> {
  return createDispatcher([entryOf(endpoint)], options.ctx ?? null, options);
}

function request(
  body: string,
  headers: Record<string, string> = {},
  path = "/webhooks/payment",
): Request {
  return new Request(`http://localhost${path}`, {
    body,
    headers: { "content-type": "application/json", ...headers },
    method: "POST",
  });
}

const BODY = '{ "event": "payment.succeeded",  "amount": 2400 }';

describe("webhook dispatch", () => {
  it("verifies the exact raw bytes before parsing into the declared schema", async () => {
    const seen: Seen[] = [];
    const rawTexts: string[] = [];
    const endpoint = jsonEndpoint((args) => {
      seen.push(args);
      rawTexts.push(new TextDecoder().decode(args.rawBody));
      args.rawBody.fill(0);
      args.headers.set("x-signature", "mutated");
      return true;
    });
    const response = await dispatchOf(endpoint, { ctx: { secret: "s" } })(
      request(BODY, { "x-signature": "sig", "x-timestamp": "123" }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ amount: 2400, event: "payment.succeeded" });
    expect(seen).toHaveLength(1);
    expect(rawTexts).toEqual([BODY]);
    expect(seen[0]?.signature).toBe("sig");
    expect(seen[0]?.ctx).toMatchObject({ secret: "s" });
    const seenCtx = seen[0]?.ctx as { afterBestEffort: unknown };
    expect(typeof seenCtx.afterBestEffort).toBe("function");
    expect(seen[0]?.headers.get("x-timestamp")).toBe("123");
  });

  it("answers every signature failure with the same response and never runs the handler", async () => {
    let handled = 0;
    const handler = (): { amount: number; event: string } => {
      handled += 1;
      return { amount: 0, event: "x" };
    };
    const failures: Response[] = [];
    const missing = jsonEndpoint(() => {
      throw new Error("verify must not run without a signature");
    }, handler);
    failures.push(
      await dispatchOf(missing)(request(BODY)),
      await dispatchOf(missing)(request(BODY, { "x-signature": "" })),
    );
    const wrong = jsonEndpoint(() => false, handler);
    failures.push(await dispatchOf(wrong)(request(BODY, { "x-signature": "bad" })));
    const truthy = jsonEndpoint(() => 1, handler);
    failures.push(await dispatchOf(truthy)(request(BODY, { "x-signature": "bad" })));
    const errors: unknown[] = [];
    const throwing = jsonEndpoint(() => {
      throw new Error("secret unavailable");
    }, handler);
    failures.push(
      await createDispatcher([entryOf(throwing)], null, {
        hooks: {
          onError: ({ error }: { error: unknown }) => {
            errors.push(error);
          },
        },
      })(request(BODY, { "x-signature": "bad" })),
    );
    expect(errors).toHaveLength(1);
    for (const failure of failures) {
      expect(failure.status).toBe(400);
      expect(failure.headers.get("content-type")).toContain("application/json");
    }
    const bodies = await Promise.all(failures.map(async (failure) => failure.text()));
    expect(new Set(bodies)).toEqual(new Set(['{"error":"webhook_signature_invalid"}']));
    expect(handled).toBe(0);
  });

  it("keeps signature failure uniform beside other invalid input", async () => {
    const endpoint = jsonEndpoint(() => false);
    const response = await dispatchOf(endpoint)(
      request(
        "not json",
        { "content-type": "text/plain", "x-signature": "bad" },
        "/webhooks/payment?source=",
      ),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "webhook_signature_invalid" });
  });

  it("parses and validates only after a valid signature", async () => {
    const endpoint = jsonEndpoint(() => true);
    const dispatch = dispatchOf(endpoint);
    const invalidJson = await dispatch(request("{", { "x-signature": "sig" }));
    expect(invalidJson.status).toBe(400);
    expect(await invalidJson.json()).toMatchObject({
      error: "validation_failed",
      issues: [{ code: "invalid_json", path: ["body"] }],
    });
    const invalidSchema = await dispatch(request('{"event":"x"}', { "x-signature": "sig" }));
    expect(invalidSchema.status).toBe(400);
    expect(await invalidSchema.json()).toMatchObject({ error: "validation_failed" });
    const wrongType = await dispatch(
      request(BODY, { "content-type": "text/plain", "x-signature": "sig" }),
    );
    expect(wrongType.status).toBe(415);
    expect(await wrongType.json()).toEqual({ error: "unsupported_media_type" });
    const charset = await dispatch(
      request(BODY, {
        "content-type": "application/json; charset=utf-8",
        "x-signature": "sig",
      }),
    );
    expect(charset.status).toBe(200);
  });

  it("reads raw bytes under the same maxBodyBytes cap before verifying", async () => {
    let verified = 0;
    const endpoint = jsonEndpoint(() => {
      verified += 1;
      return true;
    });
    const response = await dispatchOf(endpoint, { maxBodyBytes: 10 })(
      request(BODY, { "x-signature": "sig" }),
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "payload_too_large" });
    expect(verified).toBe(0);
    const declared = request(BODY, { "x-signature": "sig" });
    declared.headers.set("content-length", "9999");
    const byLength = await dispatchOf(endpoint, { maxBodyBytes: 100 })(declared);
    expect(byLength.status).toBe(413);
    expect(verified).toBe(0);
  });
});

describe("webhook body formats", () => {
  it("parses a verified form body with coerce and array fields", async () => {
    const tagSchema = v.array(v.string());
    const endpoint = defineEndpoint(
      {
        auth: "public",
        input: {
          body: v.object({
            amount: v.coerce.number(),
            tag: tagSchema,
            type: v.string(),
          }),
        },
        invalidates: [],
        method: "POST",
        output: v.object({ amount: v.number(), tag: tagSchema, type: v.string() }),
        path: "/webhooks/form",
        webhook: {
          contentType: "application/x-www-form-urlencoded",
          signatureHeader: "x-signature",
          verify: () => true,
        },
      },
      async (input) => input.body,
    );
    const dispatch = dispatchOf(endpoint);
    const response = await dispatch(
      new Request("http://localhost/webhooks/form", {
        body: "type=payment&amount=2400&tag=a&tag=b",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-signature": "sig",
        },
        method: "POST",
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ amount: 2400, tag: ["a", "b"], type: "payment" });
    const repeatedScalar = await dispatch(
      new Request("http://localhost/webhooks/form", {
        body: "type=a&type=b&type=c&amount=1&tag=x",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-signature": "sig",
        },
        method: "POST",
      }),
    );
    expect(repeatedScalar.status).toBe(400);
    expect(await repeatedScalar.json()).toMatchObject({ error: "validation_failed" });
  });

  it("parses verified text and +json bodies and answers a raw acknowledgement", async () => {
    const text = defineEndpoint(
      {
        auth: "public",
        input: { body: v.string({ minLength: 1 }) },
        invalidates: [],
        method: "POST",
        output: raw("text/plain"),
        path: "/webhooks/text",
        webhook: {
          contentType: "text/plain",
          signatureHeader: "x-signature",
          verify: () => true,
        },
      },
      async (input) =>
        new Response(`received:${input.body}`, { headers: { "content-type": "text/plain" } }),
    );
    const textResponse = await dispatchOf(text)(
      new Request("http://localhost/webhooks/text", {
        body: "ping",
        headers: { "content-type": "text/plain", "x-signature": "sig" },
        method: "POST",
      }),
    );
    expect(textResponse.status).toBe(200);
    expect(await textResponse.text()).toBe("received:ping");
    const emptyText = await dispatchOf(text)(
      new Request("http://localhost/webhooks/text", {
        body: "",
        headers: { "content-type": "text/plain", "x-signature": "sig" },
        method: "POST",
      }),
    );
    expect(emptyText.status).toBe(400);
    expect(await emptyText.json()).toMatchObject({ error: "validation_failed" });

    const plusJson = defineEndpoint(
      {
        auth: "public",
        input: { body: v.object({ event: v.string() }) },
        invalidates: [],
        method: "PUT",
        output: v.object({ ok: v.boolean() }),
        path: "/webhooks/plus",
        webhook: {
          contentType: "application/vnd.example+json",
          signatureHeader: "x-signature",
          verify: async () => true,
        },
      },
      async () => ({ ok: true }),
    );
    const plusResponse = await dispatchOf(plusJson)(
      new Request("http://localhost/webhooks/plus", {
        body: '{"event":"x"}',
        headers: { "content-type": "application/vnd.example+json", "x-signature": "sig" },
        method: "PUT",
      }),
    );
    expect(plusResponse.status).toBe(200);
  });

  it("falls back to arrayBuffer when the request has no body stream", async () => {
    const limits = {
      arrayKeys: new Set<string>(),
      ctx: null,
      maxBodyBytes: 100,
      notifyVerifyError: () => undefined,
      webhook: {
        contentType: "application/json",
        signatureHeader: "x-signature",
        verify: () => true,
      },
    };
    const schema = v.object({ event: v.string() });
    const streamed = {
      arrayBuffer: async () => new TextEncoder().encode('{"event":"x"}').buffer,
      body: null,
      headers: new Headers({ "content-type": "application/json", "x-signature": "sig" }),
    };
    const outcome = await readWebhookBodyValue(schema, streamed as never, limits);
    expect(outcome.value).toEqual({ event: "x" });
    const oversized = {
      ...streamed,
      arrayBuffer: async () => new ArrayBuffer(101),
    };
    const tooLarge = await readWebhookBodyValue(schema, oversized as never, limits);
    expect(tooLarge.response?.status).toBe(413);
  });
});
