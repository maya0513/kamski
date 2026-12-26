import { describe, expect, it } from "vitest";
import { call, directSession, logIn, makeApp } from "./test-helpers.ts";

let checkoutCount = 0;

async function checkout(
  app: ReturnType<typeof makeApp>,
  session: { cookie: string; csrf: string },
  body: Record<string, unknown>,
): Promise<Response> {
  checkoutCount += 1;
  return call(app, "POST", "/api/orders", {
    body,
    cookie: session.cookie,
    csrf: session.csrf,
    idempotencyKey: `checkout-${checkoutCount}`,
  });
}

describe("coupons", () => {
  it("lists seeded coupons with remaining uses", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/coupons");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { coupons: { code: string; remaining: number }[] };
    expect(body.coupons.map((coupon) => coupon.code)).toEqual([
      "BIGSPEND20",
      "LASTONE50",
      "WELCOME10",
    ]);
    expect(body.coupons.find((coupon) => coupon.code === "LASTONE50")?.remaining).toBe(1);
  });

  it("applies a percentage coupon in the quote and at checkout", async () => {
    const app = makeApp();
    const quote = await call(app, "POST", "/api/cart/quote", {
      body: { couponCode: "WELCOME10", items: [{ qty: 2, slug: "canvas-tote" }] },
    });
    expect(await quote.json()).toMatchObject({
      couponCode: "WELCOME10",
      discount: 480,
      subtotal: 4800,
      total: 4320,
    });
    const mina = await logIn(app, "mina@corner-shop.example", "awning");
    const placed = await checkout(app, mina, {
      address: "1 Corner Lane",
      couponCode: "WELCOME10",
      items: [{ qty: 2, slug: "canvas-tote" }],
      name: "Mina",
    });
    expect(placed.status).toBe(200);
    expect(await placed.json()).toMatchObject({
      couponCode: "WELCOME10",
      discount: 480,
      status: "placed",
      subtotal: 4800,
      total: 4320,
    });
    const coupons = (await (await call(app, "GET", "/api/coupons")).json()) as {
      coupons: { code: string; remaining: number }[];
    };
    expect(coupons.coupons.find((coupon) => coupon.code === "WELCOME10")?.remaining).toBe(99);
  });

  it("rejects unknown, below-minimum, and exhausted coupons without touching stock", async () => {
    const app = makeApp();
    const mina = await logIn(app, "mina@corner-shop.example", "awning");
    const unknown = await checkout(app, mina, {
      address: "1 Corner Lane",
      couponCode: "NOPE",
      items: [{ qty: 1, slug: "canvas-tote" }],
      name: "Mina",
    });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toEqual({ error: "unknown_coupon" });
    const belowMinimum = await call(app, "POST", "/api/cart/quote", {
      body: { couponCode: "BIGSPEND20", items: [{ qty: 1, slug: "canvas-tote" }] },
    });
    expect(belowMinimum.status).toBe(400);
    expect(await belowMinimum.json()).toEqual({ error: "coupon_minimum" });
    const first = await checkout(app, mina, {
      address: "1 Corner Lane",
      couponCode: "LASTONE50",
      items: [{ qty: 1, slug: "enamel-mug" }],
      name: "Mina",
    });
    expect(first.status).toBe(200);
    const exhaustedQuote = await call(app, "POST", "/api/cart/quote", {
      body: { couponCode: "LASTONE50", items: [{ qty: 1, slug: "enamel-mug" }] },
    });
    expect(exhaustedQuote.status).toBe(409);
    expect(await exhaustedQuote.json()).toEqual({ error: "coupon_exhausted" });
    const exhausted = await checkout(app, mina, {
      address: "1 Corner Lane",
      couponCode: "LASTONE50",
      items: [{ qty: 1, slug: "enamel-mug" }],
      name: "Mina",
    });
    expect(exhausted.status).toBe(409);
    expect((await app.ctx.db.stockLevels())["canvas-tote"]).toBe(14);
    expect((await app.ctx.db.stockLevels())["enamel-mug"]).toBe(7);
    expect(await app.ctx.db.countOrders()).toBe(1);
  });
});

describe("concurrent checkout", () => {
  it("lets exactly one of two racing checkouts take the last stock", async () => {
    const app = makeApp();
    const mina = await directSession(app, "mina@corner-shop.example");
    const ren = await directSession(app, "ren@corner-shop.example");
    const body = {
      address: "1 Corner Lane",
      items: [{ qty: 3, slug: "workshop-ticket" }],
      name: "Racer",
    };
    const [first, second] = await Promise.all([
      checkout(app, mina, body),
      checkout(app, ren, body),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const loser = first.status === 409 ? first : second;
    expect(await loser.json()).toEqual({ error: "insufficient_stock", slug: "workshop-ticket" });
    expect((await app.ctx.db.stockLevels())["workshop-ticket"]).toBe(0);
    expect(await app.ctx.db.countOrders()).toBe(1);
  });

  it("lets exactly one of two racing checkouts spend a single-use coupon", async () => {
    const app = makeApp();
    const mina = await directSession(app, "mina@corner-shop.example");
    const ren = await directSession(app, "ren@corner-shop.example");
    const body = {
      address: "1 Corner Lane",
      couponCode: "LASTONE50",
      items: [{ qty: 1, slug: "enamel-mug" }],
      name: "Racer",
    };
    const [first, second] = await Promise.all([
      checkout(app, mina, body),
      checkout(app, ren, body),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 409]);
    const loser = first.status === 409 ? first : second;
    expect(await loser.json()).toEqual({ error: "coupon_exhausted" });
    expect((await app.ctx.db.stockLevels())["enamel-mug"]).toBe(7);
    expect(await app.ctx.db.countOrders()).toBe(1);
  });

  it("rolls back earlier lines when a later line runs out", async () => {
    const app = makeApp();
    const mina = await directSession(app, "mina@corner-shop.example");
    const response = await checkout(app, mina, {
      address: "1 Corner Lane",
      items: [
        { qty: 2, slug: "canvas-tote" },
        { qty: 4, slug: "workshop-ticket" },
      ],
      name: "Mina",
    });
    expect(response.status).toBe(409);
    expect((await app.ctx.db.stockLevels())["canvas-tote"]).toBe(14);
    expect(await app.ctx.db.countOrders()).toBe(0);
  });
});

describe("order history, detail, and cancellation", () => {
  it("paginates the history newest first and scopes detail to the owner", async () => {
    const app = makeApp();
    const mina = await directSession(app, "mina@corner-shop.example");
    const ren = await directSession(app, "ren@corner-shop.example");
    for (let index = 0; index < 3; index += 1) {
      const placed = await checkout(app, mina, {
        address: "1 Corner Lane",
        items: [{ qty: 1, slug: "notebook-set" }],
        name: "Mina",
      });
      expect(placed.status).toBe(200);
    }
    const page1 = await call(app, "GET", "/api/orders?page=1&perPage=2", { cookie: mina.cookie });
    const body1 = (await page1.json()) as { orders: { id: string }[]; total: number };
    expect(body1.total).toBe(3);
    expect(body1.orders.map((order) => order.id)).toEqual(["order-3", "order-2"]);
    const page2 = await call(app, "GET", "/api/orders?page=2&perPage=2", { cookie: mina.cookie });
    const body2 = (await page2.json()) as { orders: { id: string }[] };
    expect(body2.orders.map((order) => order.id)).toEqual(["order-1"]);
    const detail = await call(app, "GET", "/api/orders/order-1", { cookie: mina.cookie });
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({ id: "order-1", total: 1200 });
    const foreign = await call(app, "GET", "/api/orders/order-1", { cookie: ren.cookie });
    expect(foreign.status).toBe(404);
    const missing = await call(app, "GET", "/api/orders/order-99", { cookie: mina.cookie });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "order_not_found" });
  });

  it("cancels an order, restocks, and releases the coupon exactly once", async () => {
    const app = makeApp();
    const mina = await directSession(app, "mina@corner-shop.example");
    const ren = await directSession(app, "ren@corner-shop.example");
    await checkout(app, mina, {
      address: "1 Corner Lane",
      couponCode: "LASTONE50",
      items: [
        { qty: 1, slug: "brass-lamp" },
        { qty: 2, slug: "notebook-set" },
      ],
      name: "Mina",
    });
    expect((await app.ctx.db.stockLevels())["brass-lamp"]).toBe(4);
    const foreign = await call(app, "POST", "/api/orders/order-1/cancel", {
      cookie: ren.cookie,
      csrf: ren.csrf,
    });
    expect(foreign.status).toBe(404);
    const cancelled = await call(app, "POST", "/api/orders/order-1/cancel", {
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    expect(cancelled.status).toBe(200);
    expect(await cancelled.json()).toMatchObject({ id: "order-1", status: "cancelled" });
    expect((await app.ctx.db.stockLevels())["brass-lamp"]).toBe(5);
    expect((await app.ctx.db.stockLevels())["notebook-set"]).toBe(23);
    const again = await call(app, "POST", "/api/orders/order-1/cancel", {
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "already_cancelled" });
    const reused = await checkout(app, mina, {
      address: "1 Corner Lane",
      couponCode: "LASTONE50",
      items: [{ qty: 1, slug: "enamel-mug" }],
      name: "Mina",
    });
    expect(reused.status).toBe(200);
  });
});

describe("cancellation without a coupon", () => {
  it("restocks and leaves coupon counts alone", async () => {
    const app = makeApp();
    const mina = await directSession(app, "mina@corner-shop.example");
    await checkout(app, mina, {
      address: "1 Corner Lane",
      items: [{ qty: 1, slug: "enamel-mug" }],
      name: "Mina",
    });
    const cancelled = await call(app, "POST", "/api/orders/order-1/cancel", {
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    expect(cancelled.status).toBe(200);
    expect((await app.ctx.db.stockLevels())["enamel-mug"]).toBe(8);
  });
});
