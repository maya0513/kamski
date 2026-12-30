import { describe, expect, it } from "vite-plus/test";
import { defineEndpoint, generateOpenApi } from "./index.ts";
import { v } from "@kamski-js/validation";
import { entryOf } from "./dispatch.test-helpers.ts";

function webhookEndpoint(path: string, signatureHeader: string, contentType = "application/json") {
  return defineEndpoint(
    {
      auth: "public",
      input: { body: v.object({ event: v.string() }) },
      invalidates: [],
      method: "POST",
      output: v.object({ ok: v.boolean() }),
      path,
      webhook: { contentType, signatureHeader, verify: () => true },
    },
    async () => ({ ok: true }),
  );
}

interface Operation {
  description?: string;
  parameters?: Record<string, unknown>[];
  requestBody?: { content: Record<string, unknown>; required: boolean };
  responses: Record<string, { content?: Record<string, unknown>; description: string }>;
  security?: Record<string, string[]>[];
  "x-kamski-webhook"?: Record<string, unknown>;
}

function documentOf(): Record<string, unknown> {
  return generateOpenApi(
    [
      entryOf(webhookEndpoint("/webhooks/payment", "x-payment-signature")),
      entryOf(
        webhookEndpoint("/webhooks/form", "x-form-signature", "application/x-www-form-urlencoded"),
      ),
      entryOf(webhookEndpoint("/webhooks/other", "x-payment-signature")),
    ],
    { title: "Shop", version: "1" },
  );
}

describe("openapi webhook", () => {
  it("declares the signature header, media type, and uniform 400", () => {
    const document = documentOf();
    const paths = document.paths as Record<string, Record<string, Operation>>,
      operation = paths["/webhooks/payment"]?.post;
    expect(operation?.["x-kamski-webhook"]).toEqual({
      contentType: "application/json",
      signatureHeader: "x-payment-signature",
    });
    expect(operation?.description).toContain("verified before the body is parsed");
    const parameter = operation?.parameters?.find((entry) => entry.name === "x-payment-signature");
    expect(parameter).toMatchObject({ in: "header", required: true });
    expect(String(parameter?.description)).toContain("exact raw request body");
    expect(operation?.security).toEqual([{ webhookSignature: [] }]);
    expect(Object.keys(operation?.requestBody?.content ?? {})).toEqual(["application/json"]);
    expect(operation?.responses["400"]?.description).toContain(
      "Webhook signature verification failed",
    );
    expect(JSON.stringify(operation?.responses["400"]?.content)).toContain(
      "webhook_signature_invalid",
    );
    expect(Object.keys(operation?.responses ?? {})).toEqual(
      expect.arrayContaining(["200", "400", "404", "413", "415", "500"]),
    );
  });

  it("names one security scheme per signature header", () => {
    const document = documentOf();
    const paths = document.paths as Record<string, Record<string, Operation>>;
    const components = document.components as {
      securitySchemes: Record<string, Record<string, unknown>>;
    };
    expect(components.securitySchemes).toEqual({
      webhookSignature: { in: "header", name: "x-payment-signature", type: "apiKey" },
      webhookSignature2: { in: "header", name: "x-form-signature", type: "apiKey" },
    });
    const form = paths["/webhooks/form"]?.post;
    expect(Object.keys(form?.requestBody?.content ?? {})).toEqual([
      "application/x-www-form-urlencoded",
    ]);
    expect(form?.security).toEqual([{ webhookSignature2: [] }]);
    expect(paths["/webhooks/other"]?.post?.security).toEqual([{ webhookSignature: [] }]);
  });

  it("leaves endpoints without the declaration untouched", () => {
    const plain = defineEndpoint(
        {
          auth: "public",
          input: { body: v.object({ event: v.string() }) },
          invalidates: [],
          method: "POST",
          output: v.object({ ok: v.boolean() }),
          path: "/plain",
        },
        async () => ({ ok: true }),
      ),
      document = generateOpenApi([entryOf(plain)], { title: "Shop", version: "1" }),
      paths = document.paths as Record<string, Record<string, Operation>>,
      operation = paths["/plain"]?.post;
    expect(operation?.["x-kamski-webhook"]).toBeUndefined();
    expect(operation?.security).toBeUndefined();
    expect(document.components).toBeUndefined();
    expect(JSON.stringify(operation?.responses["400"]?.content)).not.toContain(
      "webhook_signature_invalid",
    );
  });
});
