import { describe, expect, it, vi } from "vitest";
import { call, logIn, makeApp } from "./test-helpers.ts";

describe("health endpoint", () => {
  it("reports the catalog size", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ products: 6, status: "ok" });
  });

  it("answers 404 for unknown paths", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/nope");
    expect(response.status).toBe(404);
  });
});

describe("cart quote endpoint", () => {
  it("prices known products", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/cart/quote", {
      body: {
        items: [
          { qty: 2, slug: "canvas-tote" },
          { qty: 1, slug: "notebook-set" },
        ],
      },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { lines: { lineTotal: number }[]; total: number };
    expect(body.total).toBe(2400 * 2 + 1200);
    expect(body.lines[0]?.lineTotal).toBe(4800);
  });

  it("prices an empty cart as zero", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/cart/quote", { body: { items: [] } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      couponCode: null,
      discount: 0,
      lines: [],
      subtotal: 0,
      total: 0,
    });
  });

  it("rejects unknown products", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/cart/quote", {
      body: { items: [{ qty: 1, slug: "invisible-ink" }] },
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "unknown_product", slug: "invisible-ink" });
  });

  it("rejects quantities beyond stock, including duplicates and sold-out items", async () => {
    const app = makeApp();
    const over = await call(app, "POST", "/api/cart/quote", {
      body: { items: [{ qty: 6, slug: "brass-lamp" }] },
    });
    expect(over.status).toBe(409);
    expect(await over.json()).toEqual({ error: "insufficient_stock", slug: "brass-lamp" });
    const duplicated = await call(app, "POST", "/api/cart/quote", {
      body: {
        items: [
          { qty: 3, slug: "brass-lamp" },
          { qty: 3, slug: "brass-lamp" },
        ],
      },
    });
    expect(duplicated.status).toBe(409);
    expect(await duplicated.json()).toEqual({
      error: "insufficient_stock",
      slug: "brass-lamp",
    });
    const soldOut = await call(app, "POST", "/api/cart/quote", {
      body: { items: [{ qty: 1, slug: "wooden-stool" }] },
    });
    expect(soldOut.status).toBe(409);
    app.ctx.products.push({
      name: "Unstocked",
      price: 100,
      slug: "unstocked",
      stock: 5,
    } as never);
    const unstocked = await call(app, "POST", "/api/cart/quote", {
      body: { items: [{ qty: 1, slug: "unstocked" }] },
    });
    expect(unstocked.status).toBe(409);
    const exact = await call(app, "POST", "/api/cart/quote", {
      body: { items: [{ qty: 5, slug: "brass-lamp" }] },
    });
    expect(exact.status).toBe(200);
  });

  it("rejects fractional or zero quantities", async () => {
    const app = makeApp();
    const fractional = await call(app, "POST", "/api/cart/quote", {
      body: { items: [{ qty: 1.5, slug: "canvas-tote" }] },
    });
    expect(fractional.status).toBe(400);
    const zero = await call(app, "POST", "/api/cart/quote", {
      body: { items: [{ qty: 0, slug: "canvas-tote" }] },
    });
    expect(zero.status).toBe(400);
  });
});

describe("login and session endpoints", () => {
  it("rejects a wrong password", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/login", {
      body: { email: "mina@corner-shop.example", password: "wrong" },
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "invalid_credentials" });
  });

  it("rejects an unknown email", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/login", {
      body: { email: "nobody@corner-shop.example", password: "awning" },
    });
    expect(response.status).toBe(401);
  });

  it("rejects a malformed body", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/login", {
      body: { email: "a@", password: "awning" },
    });
    expect(response.status).toBe(400);
  });

  it("logs in and identifies the user via /api/me", async () => {
    const app = makeApp();
    const { cookie } = await logIn(app, "mina@corner-shop.example", "awning");
    expect(cookie).toContain("corner_shop_session=");
    const me = await call(app, "GET", "/api/me", { cookie });
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ id: "u-mina", name: "Mina Sato", role: "admin" });
  });

  it("renews the session and CSRF cookies once half the session lifetime has passed", async () => {
    const app = makeApp(),
      t0 = 1_700_000_000_000,
      now = vi.spyOn(Date, "now").mockReturnValue(t0);
    try {
      const { cookie, csrf } = await logIn(app, "mina@corner-shop.example", "awning");
      const fresh = await call(app, "GET", "/api/me", { cookie });
      expect(fresh.status).toBe(200);
      expect(fresh.headers.get("set-cookie")).toBeNull();
      now.mockReturnValue(t0 + 1800 * 1000);
      const renewed = await call(app, "GET", "/api/me", { cookie });
      expect(renewed.status).toBe(200);
      const cookies = renewed.headers.getSetCookie();
      expect(cookies).toHaveLength(2);
      expect(cookies[0]).toContain(`${cookie};`);
      expect(cookies[0]).toContain("Max-Age=3600");
      expect(cookies[1]).toContain(`kamski_csrf=${csrf};`);
      expect(cookies[1]).toContain("Max-Age=3600");
      now.mockReturnValue(t0 + (1800 + 3599) * 1000);
      const stillValid = await call(app, "GET", "/api/me", { cookie });
      expect(stillValid.status).toBe(200);
    } finally {
      now.mockRestore();
    }
  });

  it("rejects /api/me without a session", async () => {
    const app = makeApp();
    const me = await call(app, "GET", "/api/me");
    expect(me.status).toBe(401);
  });

  it("logs out and destroys the session", async () => {
    const app = makeApp();
    const { cookie, csrf } = await logIn(app, "ren@corner-shop.example", "basket");
    const out = await call(app, "POST", "/api/logout", { cookie, csrf });
    expect(out.status).toBe(200);
    expect(await out.json()).toEqual({ ok: true });
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    const me = await call(app, "GET", "/api/me", { cookie });
    expect(me.status).toBe(401);
  });

  it("rejects logout without CSRF", async () => {
    const app = makeApp();
    const { cookie } = await logIn(app, "ren@corner-shop.example", "basket");
    const out = await call(app, "POST", "/api/logout", { cookie });
    expect(out.status).toBe(403);
    expect(await out.json()).toEqual({ error: "csrf_failed" });
  });
});

describe("checkout and order history", () => {
  it("rejects checkout without a session", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/orders", {
      body: { address: "1 Corner Lane", items: [{ qty: 1, slug: "canvas-tote" }], name: "Mina" },
    });
    expect(response.status).toBe(401);
  });

  it("rejects checkout without CSRF", async () => {
    const app = makeApp();
    const { cookie } = await logIn(app, "mina@corner-shop.example", "awning");
    const response = await call(app, "POST", "/api/orders", {
      body: { address: "1 Corner Lane", items: [{ qty: 1, slug: "canvas-tote" }], name: "Mina" },
      cookie,
    });
    expect(response.status).toBe(403);
  });

  it("rejects an empty cart", async () => {
    const app = makeApp();
    const { cookie, csrf } = await logIn(app, "mina@corner-shop.example", "awning");
    const response = await call(app, "POST", "/api/orders", {
      body: { address: "1 Corner Lane", items: [], name: "Mina" },
      cookie,
      csrf,
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; issues: { path: unknown[] }[] };
    expect(body.error).toBe("validation_failed");
    expect(body.issues.some((issue) => issue.path.includes("items"))).toBe(true);
  });

  it("rejects unknown products and over-stock orders", async () => {
    const app = makeApp();
    const { cookie, csrf } = await logIn(app, "mina@corner-shop.example", "awning");
    const unknown = await call(app, "POST", "/api/orders", {
      body: { address: "1 Corner Lane", items: [{ qty: 1, slug: "invisible-ink" }], name: "Mina" },
      cookie,
      csrf,
      idempotencyKey: "unknown-product",
    });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toEqual({ error: "unknown_product", slug: "invisible-ink" });
    const over = await call(app, "POST", "/api/orders", {
      body: {
        address: "1 Corner Lane",
        items: [{ qty: 4, slug: "workshop-ticket" }],
        name: "Mina",
      },
      cookie,
      csrf,
      idempotencyKey: "over-stock",
    });
    expect(over.status).toBe(409);
    expect(await over.json()).toEqual({ error: "insufficient_stock", slug: "workshop-ticket" });
    const cumulative = await call(app, "POST", "/api/orders", {
      body: {
        address: "1 Corner Lane",
        items: [
          { qty: 2, slug: "workshop-ticket" },
          { qty: 2, slug: "workshop-ticket" },
        ],
        name: "Mina",
      },
      cookie,
      csrf,
      idempotencyKey: "cumulative-stock",
    });
    expect(cumulative.status).toBe(409);
  });

  it("places an order, decrements stock, and lists it in the history", async () => {
    const app = makeApp();
    const mina = await logIn(app, "mina@corner-shop.example", "awning");
    const placed = await call(app, "POST", "/api/orders", {
      body: { address: "1 Corner Lane", items: [{ qty: 2, slug: "canvas-tote" }], name: "Mina" },
      cookie: mina.cookie,
      csrf: mina.csrf,
      idempotencyKey: "placed-order",
    });
    expect(placed.status).toBe(200);
    const order = (await placed.json()) as { id: string; total: number };
    expect(order.id).toBe("order-1");
    expect(order.total).toBe(4800);
    expect((await app.ctx.db.stockLevels())["canvas-tote"]).toBe(12);

    const history = await call(app, "GET", "/api/orders", { cookie: mina.cookie });
    const body = (await history.json()) as { orders: { id: string }[]; total: number };
    expect(body.orders.map((entry) => entry.id)).toEqual(["order-1"]);
    expect(body.total).toBe(1);

    const ren = await logIn(app, "ren@corner-shop.example", "basket");
    const other = await call(app, "GET", "/api/orders", { cookie: ren.cookie });
    expect(((await other.json()) as { orders: unknown[] }).orders).toHaveLength(0);
  });
});

describe("admin cache invalidation endpoint", () => {
  it("rejects anonymous callers", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "shop-notice" },
    });
    expect(response.status).toBe(401);
  });

  it("rejects members", async () => {
    const app = makeApp();
    const ren = await logIn(app, "ren@corner-shop.example", "basket");
    const response = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "shop-notice" },
      cookie: ren.cookie,
      csrf: ren.csrf,
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
  });

  it("rejects admins without CSRF", async () => {
    const app = makeApp();
    const mina = await logIn(app, "mina@corner-shop.example", "awning");
    const response = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "shop-notice" },
      cookie: mina.cookie,
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "csrf_failed" });
  });

  it("lets an admin invalidate a tag", async () => {
    const app = makeApp();
    const mina = await logIn(app, "mina@corner-shop.example", "awning");
    const response = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "shop-notice" },
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, tag: "shop-notice" });
  });
});
