import { describe, expect, it } from "vitest";
import { call, logIn, makeApp, type TestApp } from "./test-helpers.ts";

async function sign(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const hex = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return `sha256=${hex}`;
}

async function deliver(
  app: TestApp,
  payload: Record<string, unknown>,
  signature?: string,
): Promise<Response> {
  const body = JSON.stringify(payload);
  return app.dispatch(
    new Request("http://localhost/api/webhooks/payment", {
      body,
      headers: {
        "content-type": "application/json",
        "x-payment-signature": signature ?? (await sign(app.ctx.paymentWebhookSecret, body)),
      },
      method: "POST",
    }),
  );
}

async function placeOrder(app: TestApp): Promise<{ cookie: string; csrf: string }> {
  const mina = await logIn(app, "mina@corner-shop.example", "awning");
  const placed = await call(app, "POST", "/api/orders", {
    body: {
      address: "1 Corner Lane",
      items: [{ qty: 1, slug: "canvas-tote" }],
      name: "Mina",
    },
    cookie: mina.cookie,
    csrf: mina.csrf,
    idempotencyKey: "payment-webhook-order",
  });
  expect(placed.status).toBe(200);
  return mina;
}

const payload = {
  amount: 2400,
  eventId: "evt-1",
  orderId: "order-1",
  type: "payment.succeeded",
};

describe("payment webhook", () => {
  it("marks the order paid on a signed delivery and absorbs the duplicate", async () => {
    const app = makeApp();
    const mina = await placeOrder(app);
    const delivered = await deliver(app, payload);
    expect(delivered.status).toBe(200);
    expect(await delivered.json()).toEqual({
      duplicate: false,
      ok: true,
      orderId: "order-1",
      status: "paid",
    });
    const duplicate = await deliver(app, payload);
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toMatchObject({ duplicate: true, status: "paid" });
    const detail = await call(app, "GET", "/api/orders/order-1", { cookie: mina.cookie });
    expect(await detail.json()).toMatchObject({ id: "order-1", status: "paid" });
    const cancel = await call(app, "POST", "/api/orders/order-1/cancel", {
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    expect(cancel.status).toBe(409);
    expect(await cancel.json()).toEqual({ error: "already_paid" });
  });

  it("answers a bad or malformed signature uniformly and leaves the order placed", async () => {
    const app = makeApp();
    const mina = await placeOrder(app);
    for (const signature of [`sha256=${"0".repeat(64)}`, "not-a-signature", ""]) {
      const response = await deliver(app, payload, signature);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "webhook_signature_invalid" });
    }
    const detail = await call(app, "GET", "/api/orders/order-1", { cookie: mina.cookie });
    expect(await detail.json()).toMatchObject({ status: "placed" });
  });

  it("names unknown orders, amount mismatches, and cancelled orders", async () => {
    const app = makeApp();
    const mina = await placeOrder(app);
    const unknown = await deliver(app, { ...payload, orderId: "order-99" });
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: "order_not_found" });
    const mismatch = await deliver(app, { ...payload, amount: 100 });
    expect(mismatch.status).toBe(422);
    expect(await mismatch.json()).toEqual({ error: "amount_mismatch" });
    const cancelled = await call(app, "POST", "/api/orders/order-1/cancel", {
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    expect(cancelled.status).toBe(200);
    const late = await deliver(app, payload);
    expect(late.status).toBe(409);
    expect(await late.json()).toEqual({ error: "order_cancelled" });
  });
});
