import { describe, expect, it } from "vite-plus/test";
import {
  csv,
  defineEndpoint,
  defineRequirement,
  multipart,
  raw,
  socket,
  sse,
  type Endpoint,
} from "./index.ts";
import { v } from "@kamski-js/validation";

const webhook = {
  contentType: "application/json",
  signatureHeader: "x-signature",
  verify: () => true,
};

function declare(extra: Record<string, unknown>): Endpoint {
  return defineEndpoint(
    {
      auth: "public",
      input: { body: v.object({ event: v.string() }) },
      invalidates: [],
      method: "POST",
      output: v.object({ ok: v.boolean() }),
      path: "/webhooks/payment",
      ...extra,
    } as never,
    (async () => ({ ok: true })) as never,
  );
}

describe("webhook declaration", () => {
  it("carries the normalized seam and leaves other endpoints unflagged", () => {
    const endpoint = declare({
      webhook: { ...webhook, contentType: "Application/JSON", signatureHeader: "X-Signature" },
    });
    expect(endpoint.webhook).toMatchObject({
      contentType: "application/json",
      signatureHeader: "x-signature",
    });
    expect(declare({}).webhook).toBeUndefined();
    expect(declare({ output: raw("text/plain"), webhook }).webhook?.signatureHeader).toBe(
      "x-signature",
    );
    for (const contentType of [
      "application/vnd.example+json",
      "application/x-www-form-urlencoded",
      "text/plain",
    ]) {
      expect(declare({ webhook: { ...webhook, contentType } }).webhook?.contentType).toBe(
        contentType,
      );
    }
    for (const method of ["PUT", "PATCH"]) {
      expect(declare({ method, webhook }).webhook).toBeDefined();
    }
  });

  it("rejects a malformed seam with the place, cause, and fix", () => {
    expect(() => declare({ webhook: true })).toThrow("webhook as a non-object");
    expect(() => declare({ webhook: [] })).toThrow("webhook as a non-object");
    expect(() => declare({ webhook: { ...webhook, secret: "x" } })).toThrow(
      'unknown field "secret"',
    );
    expect(() => declare({ webhook: { ...webhook, contentType: 42 } })).toThrow(
      "webhook.contentType outside a string",
    );
    expect(() =>
      declare({ webhook: { ...webhook, contentType: "application/json; charset=utf-8" } }),
    ).toThrow("without parameters");
    expect(() => declare({ webhook: { ...webhook, contentType: "application/xml" } })).toThrow(
      "one supported media type essence",
    );
    expect(() => declare({ webhook: { ...webhook, signatureHeader: 42 } })).toThrow(
      "webhook.signatureHeader outside a string",
    );
    expect(() => declare({ webhook: { ...webhook, signatureHeader: "bad header" } })).toThrow(
      "provider signature header name",
    );
    expect(() => declare({ webhook: { ...webhook, signatureHeader: "host" } })).toThrow(
      "transport or browser owns",
    );
    expect(() => declare({ webhook: { ...webhook, signatureHeader: "sec-fetch-site" } })).toThrow(
      "transport or browser owns",
    );
    expect(() => declare({ webhook: { ...webhook, verify: "hmac" } })).toThrow(
      "webhook.verify outside a function",
    );
  });

  it("rejects placements where the signature cannot be the authentication", () => {
    expect(() => declare({ method: "GET", webhook })).toThrow("signed delivery carries a body");
    expect(() =>
      declare({
        auth: {
          requires: [defineRequirement("session", () => ({ ok: true as const, value: true }))],
        },
        webhook,
      }),
    ).toThrow("signature is the authentication");
    expect(() => declare({ input: {}, webhook })).toThrow("without a payload schema");
    const multipartBody = multipart(v.object({ event: v.string() }));
    expect(() => declare({ input: { body: multipartBody }, webhook })).toThrow(
      "without a payload schema",
    );
    expect(() =>
      declare({
        input: {
          body: v.object({ event: v.string() }),
          headers: v.object({ "x-signature": v.string() }),
        },
        webhook,
      }),
    ).toThrow("declaration owns the signature header");
    expect(() =>
      declare({
        idempotency: {
          maxStoredResponseBytes: 1024,
          principal: () => "provider",
          retainCompletedMs: 1000,
          retainPendingMs: 1000,
          store: () => {
            throw new Error("unused");
          },
        },
        webhook,
      }),
    ).toThrow("provider does not send an Idempotency-Key");
  });

  it("rejects streamed and csv outputs", () => {
    expect(() =>
      declare({
        method: "GET",
        output: sse({ tick: v.string() }),
        webhook,
      }),
    ).toThrow("beside a sse output");
    expect(() =>
      declare({
        input: undefined,
        method: "GET",
        output: socket({ receive: v.string(), send: v.string() }),
        webhook,
      }),
    ).toThrow("declares webhook beside a socket output");
    expect(() =>
      declare({
        output: csv([{ name: "event", value: (row: string) => row }]),
        webhook,
      }),
    ).toThrow("beside a csv output");
  });

  it("allows v.coerce only for a form webhook body", () => {
    const body = v.object({ amount: v.coerce.number() });
    expect(
      declare({
        input: { body },
        webhook: { ...webhook, contentType: "application/x-www-form-urlencoded" },
      }).webhook?.contentType,
    ).toBe("application/x-www-form-urlencoded");
    expect(() => declare({ input: { body }, webhook })).toThrow("uses v.coerce in a JSON body");
  });
});
