import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { socket, sse } from "./index.ts";
import { assertOutputAndResponses } from "./endpoints/endpoint-declaration.ts";
import {
  assertIdempotencyPlacement,
  assertWebhookPlacement,
  declaredCorsOf,
} from "./endpoints/endpoint-placement.ts";

const CTX = "endpoint POST /x";
const PARTNER = "https://partner.example";
const okOutput = v.object({ ok: v.boolean() });

function corsOptions(exposeHeaders: string[]): never {
  return {
    auth: "public",
    cors: { exposeHeaders, origins: [PARTNER] },
    method: "GET",
    output: okOutput,
    path: "/x",
  } as never;
}

function headOptions(output: unknown): never {
  return { auth: "public", method: "HEAD", output, path: "/x" } as never;
}

describe("placement checks", () => {
  it("refuses framework-owned headers beside other declared headers", () => {
    expect(() => {
      assertIdempotencyPlacement(
        {
          auth: "public",
          input: { headers: v.object({ "idempotency-key": v.string(), "x-other": v.string() }) },
          method: "POST",
          output: okOutput,
          path: "/x",
        } as never,
        CTX,
      );
    }).toThrow("declares idempotency and also declares the idempotency-key header");
    expect(() => {
      assertIdempotencyPlacement(
        {
          auth: "public",
          method: "POST",
          output: okOutput,
          path: "/x",
          responseHeaders: { "Idempotency-Replayed": "Replayed", "x-other": "Other" },
        } as never,
        CTX,
      );
    }).toThrow("declares idempotency and also declares the idempotency-replayed response header");
    expect(() => {
      assertIdempotencyPlacement(
        {
          auth: "public",
          input: { headers: v.object({ "x-one": v.string(), "x-two": v.string() }) },
          method: "POST",
          output: okOutput,
          path: "/x",
          responseHeaders: { "x-one": "One", "x-two": "Two" },
        } as never,
        CTX,
      );
    }).not.toThrow();
  });

  it("refuses a declared signature header beside other headers only", () => {
    const base = {
      auth: "public",
      method: "POST",
      output: okOutput,
      path: "/x",
    };
    expect(() => {
      assertWebhookPlacement({
        context: CTX,
        declaredIdempotency: undefined,
        options: {
          ...base,
          input: {
            body: v.object({ id: v.string() }),
            headers: v.object({ "x-other": v.string(), "x-signature": v.string() }),
          },
        } as never,
        webhook: {
          contentType: "application/json",
          signatureHeader: "x-signature",
          verify: () => true,
        },
      });
    }).toThrow("declares webhook and also declares the x-signature header");
    expect(() => {
      assertWebhookPlacement({
        context: CTX,
        declaredIdempotency: undefined,
        options: {
          ...base,
          input: {
            body: v.object({ id: v.string() }),
            headers: v.object({ "x-other": v.string() }),
          },
        } as never,
        webhook: {
          contentType: "application/json",
          signatureHeader: "x-signature",
          verify: () => true,
        },
      });
    }).not.toThrow();
  });
});

describe("cors placement checks", () => {
  it("exposes framework headers only when their declaration is present", () => {
    expect(() =>
      declaredCorsOf({
        context: CTX,
        declaredIdempotency: {} as never,
        declaredRateLimits: undefined,
        declaredWebhook: undefined,
        options: corsOptions(["idempotency-replayed"]),
      }),
    ).not.toThrow();
    expect(() =>
      declaredCorsOf({
        context: CTX,
        declaredIdempotency: undefined,
        declaredRateLimits: undefined,
        declaredWebhook: undefined,
        options: corsOptions(["idempotency-replayed"]),
      }),
    ).toThrow('declares cors.exposeHeaders with "idempotency-replayed"');
    expect(() =>
      declaredCorsOf({
        context: CTX,
        declaredIdempotency: undefined,
        declaredRateLimits: [{}] as never,
        declaredWebhook: undefined,
        options: corsOptions(["retry-after"]),
      }),
    ).not.toThrow();
    expect(() =>
      declaredCorsOf({
        context: CTX,
        declaredIdempotency: undefined,
        declaredRateLimits: undefined,
        declaredWebhook: undefined,
        options: corsOptions(["retry-after"]),
      }),
    ).toThrow('declares cors.exposeHeaders with "retry-after"');
  });

  it("does not require exposing optional response headers", () => {
    expect(() =>
      declaredCorsOf({
        context: CTX,
        declaredIdempotency: undefined,
        declaredRateLimits: undefined,
        declaredWebhook: undefined,
        options: {
          auth: "public",
          cors: { origins: [PARTNER] },
          method: "GET",
          output: okOutput,
          path: "/x",
          responseHeaders: { "x-a": "Aye", "x-b": { required: false } },
        } as never,
      }),
    ).not.toThrow();
  });
});

describe("output and response declaration subjects", () => {
  it("refuses a body output on HEAD and names streamed outputs by their own rule", () => {
    const sseOutput = sse({ tick: v.string() }),
      socketOutput = socket({ receive: v.string(), send: v.string() });
    expect(() => assertOutputAndResponses(headOptions(okOutput), CTX, [])).toThrow(
      `${CTX} declares a body output on HEAD: a HEAD response carries no body, so declare output: noContent() and put the metadata in responseHeaders`,
    );
    expect(() => assertOutputAndResponses(headOptions(sseOutput), CTX, [])).toThrow(
      "declares sse events: sse endpoints must use GET",
    );
    expect(() => assertOutputAndResponses(headOptions(socketOutput), CTX, [])).toThrow(
      'declares a socket output with method HEAD: a socket endpoint declares method "GET"',
    );
  });

  it("names error responses and responseHeaders in their errors", () => {
    expect(() =>
      assertOutputAndResponses(
        {
          auth: "public",
          errors: { 299: v.object({ error: v.string() }) },
          method: "GET",
          output: okOutput,
          path: "/x",
        } as never,
        CTX,
        [],
      ),
    ).toThrow(`${CTX} declares error responses with status 299`);
    expect(() =>
      assertOutputAndResponses(
        {
          auth: "public",
          method: "GET",
          output: okOutput,
          path: "/x",
          responseHeaders: { "content-type": "Owned" },
        } as never,
        CTX,
        [],
      ),
    ).toThrow(`${CTX} declares responseHeaders with the header "content-type"`);
  });
});
