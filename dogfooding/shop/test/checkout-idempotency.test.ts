import { describe, expect, it } from "vitest";
import { call, logIn, makeApp } from "./test-helpers.ts";

const orderBody = {
  address: "1 Corner Lane",
  items: [{ qty: 1, slug: "canvas-tote" }],
  name: "Mina",
};

describe("checkout idempotency", () => {
  it("replays the same order for a repeated key instead of placing a second one", async () => {
    const app = makeApp(),
      mina = await logIn(app, "mina@corner-shop.example", "awning"),
      options = {
        body: orderBody,
        cookie: mina.cookie,
        csrf: mina.csrf,
        idempotencyKey: "checkout-attempt-1",
      };
    const first = await call(app, "POST", "/api/orders", options);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ id: "order-1", total: 2400 });
    const replay = await call(app, "POST", "/api/orders", options);
    expect(replay.status).toBe(200);
    expect(replay.headers.get("idempotency-replayed")).toBe("true");
    expect(await replay.json()).toMatchObject({ id: "order-1", total: 2400 });
    expect((await app.ctx.db.stockLevels())["canvas-tote"]).toBe(13);
    const history = await call(app, "GET", "/api/orders", { cookie: mina.cookie });
    expect(((await history.json()) as { total: number }).total).toBe(1);
  });

  it("requires a key and refuses a reused key with a different cart", async () => {
    const app = makeApp(),
      mina = await logIn(app, "mina@corner-shop.example", "awning");
    const missing = await call(app, "POST", "/api/orders", {
      body: orderBody,
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ error: "idempotency_key_required" });
    await call(app, "POST", "/api/orders", {
      body: orderBody,
      cookie: mina.cookie,
      csrf: mina.csrf,
      idempotencyKey: "checkout-attempt-1",
    });
    const mismatch = await call(app, "POST", "/api/orders", {
      body: { ...orderBody, items: [{ qty: 2, slug: "canvas-tote" }] },
      cookie: mina.cookie,
      csrf: mina.csrf,
      idempotencyKey: "checkout-attempt-1",
    });
    expect(mismatch.status).toBe(422);
    expect(await mismatch.json()).toEqual({ error: "idempotency_key_reused" });
    expect((await app.ctx.db.stockLevels())["canvas-tote"]).toBe(13);
  });

  it("scopes the key to the signed-in user", async () => {
    const app = makeApp(),
      mina = await logIn(app, "mina@corner-shop.example", "awning"),
      ren = await logIn(app, "ren@corner-shop.example", "basket");
    const first = await call(app, "POST", "/api/orders", {
      body: orderBody,
      cookie: mina.cookie,
      csrf: mina.csrf,
      idempotencyKey: "shared-key",
    });
    expect(await first.json()).toMatchObject({ id: "order-1" });
    const second = await call(app, "POST", "/api/orders", {
      body: { ...orderBody, name: "Ren" },
      cookie: ren.cookie,
      csrf: ren.csrf,
      idempotencyKey: "shared-key",
    });
    expect(second.status).toBe(200);
    expect(second.headers.get("idempotency-replayed")).toBeNull();
    expect(await second.json()).toMatchObject({ id: "order-2" });
  });
});
