import { defineEndpoint, json, type WebhookVerifyArgs } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";

const SIGNATURE_PATTERN = /^sha256=(?<hex>[0-9a-f]{64})$/u;

async function verifyPaymentSignature(args: WebhookVerifyArgs<AppCtx>): Promise<boolean> {
  const hex = SIGNATURE_PATTERN.exec(args.signature)?.groups?.hex;
  if (hex === undefined) {
    return false;
  }
  const signature = new Uint8Array(32);
  for (let index = 0; index < signature.length; index += 1) {
    signature[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(args.ctx.paymentWebhookSecret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify("HMAC", key, signature, args.rawBody);
}

export default defineEndpoint(
  {
    auth: "public",
    errors: {
      404: v.object({ error: v.literal("order_not_found") }),
      409: v.object({ error: v.literal("order_cancelled") }),
      422: v.object({ error: v.literal("amount_mismatch") }),
    },
    input: {
      body: v.object({
        amount: v.number({ int: true, min: 0 }),
        eventId: v.string({ minLength: 1 }),
        orderId: v.string({ minLength: 1 }),
        type: v.literal("payment.succeeded"),
      }),
    },
    invalidates: [],
    method: "POST",
    output: v.object({
      duplicate: v.boolean(),
      ok: v.literal(true),
      orderId: v.string(),
      status: v.literal("paid"),
    }),
    path: "/api/webhooks/payment",
    webhook: {
      contentType: "application/json",
      signatureHeader: "x-payment-signature",
      verify: verifyPaymentSignature,
    },
  },
  async (input, ctx: Readonly<AppCtx>) => {
    const result = await ctx.db.markOrderPaid(input.body.orderId, input.body.amount);
    if (!result.ok) {
      const status =
        result.error === "order_not_found" ? 404 : result.error === "order_cancelled" ? 409 : 422;
      return json(status, { error: result.error });
    }
    return {
      duplicate: result.duplicate,
      ok: true as const,
      orderId: result.order.id,
      status: "paid" as const,
    };
  },
);
