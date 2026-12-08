import { describe, expect, it } from "vitest";
import { sessions } from "../sessions.ts";
import { call, logIn, makeApp } from "./helpers.ts";

describe("login and session endpoints", () => {
  it("rejects a wrong password", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/login", {
      body: { email: "ada@saurus.example", password: "wrong" },
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "invalid_credentials" });
  });

  it("rejects an unknown email", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/login", {
      body: { email: "nobody@saurus.example", password: "amber" },
    });
    expect(response.status).toBe(401);
  });

  it("rejects a malformed body", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/login", {
      body: { email: "a@", password: "amber" },
    });
    expect(response.status).toBe(400);
  });

  it("logs in and identifies the user via /api/me", async () => {
    const app = makeApp();
    const { cookie } = await logIn(app, "ada@saurus.example", "amber");
    expect(cookie).toContain("saurus_session=");
    const me = await call(app, "GET", "/api/me", { cookie });
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ id: "u-ada", name: "Ada Kaseki", role: "admin" });
  });

  it("rejects /api/me without a session", async () => {
    const app = makeApp();
    const me = await call(app, "GET", "/api/me");
    expect(me.status).toBe(401);
  });

  it("logs out and destroys the session", async () => {
    const app = makeApp();
    const { cookie, csrf } = await logIn(app, "kenji@saurus.example", "fern");
    const out = await call(app, "POST", "/api/logout", { cookie, csrf });
    expect(out.status).toBe(200);
    expect(await out.json()).toEqual({ ok: true });
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    const me = await call(app, "GET", "/api/me", { cookie });
    expect(me.status).toBe(401);
  });
});

describe("profile endpoint", () => {
  it("requires CSRF", async () => {
    const app = makeApp();
    const { cookie } = await logIn(app, "ada@saurus.example", "amber");
    const response = await call(app, "POST", "/api/profile", {
      body: { name: "Ada K." },
      cookie,
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "csrf_failed" });
  });

  it("updates the display name in the session and the user record", async () => {
    const app = makeApp();
    const { cookie, csrf } = await logIn(app, "ada@saurus.example", "amber");
    const response = await call(app, "POST", "/api/profile", {
      body: { name: "Ada K." },
      cookie,
      csrf,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ name: "Ada K." });
    expect(app.ctx.users.find((user) => user.id === "u-ada")?.name).toBe("Ada K.");
    const me = await call(app, "GET", "/api/me", { cookie });
    expect(((await me.json()) as { name: string }).name).toBe("Ada K.");
  });

  it("tolerates a session whose user record is gone", async () => {
    const app = makeApp();
    const { session, setCookie } = await sessions.createSession({
      name: "Ghost",
      role: "member",
      userId: "u-ghost",
    });
    const csrf = await sessions.issueCsrfToken(session.id);
    const response = await call(app, "POST", "/api/profile", {
      body: { name: "Ghost Renamed" },
      cookie: setCookie.split(";")[0] as string,
      csrf,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ name: "Ghost Renamed" });
  });

  it("rejects an empty name", async () => {
    const app = makeApp();
    const { cookie, csrf } = await logIn(app, "ada@saurus.example", "amber");
    const response = await call(app, "POST", "/api/profile", {
      body: { name: "" },
      cookie,
      csrf,
    });
    expect(response.status).toBe(400);
  });
});

describe("checkout and order history", () => {
  it("rejects checkout without a session", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/orders", {
      body: { address: "1 Fossil Way", items: [{ qty: 1, slug: "plush-trex" }], name: "Ada" },
    });
    expect(response.status).toBe(401);
  });

  it("rejects an empty cart", async () => {
    const app = makeApp();
    const { cookie, csrf } = await logIn(app, "ada@saurus.example", "amber");
    const response = await call(app, "POST", "/api/orders", {
      body: { address: "1 Fossil Way", items: [], name: "Ada" },
      cookie,
      csrf,
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "empty_cart" });
  });

  it("rejects unknown products and over-stock orders", async () => {
    const app = makeApp();
    const { cookie, csrf } = await logIn(app, "ada@saurus.example", "amber");
    const unknown = await call(app, "POST", "/api/orders", {
      body: { address: "1 Fossil Way", items: [{ qty: 1, slug: "real-dinosaur" }], name: "Ada" },
      cookie,
      csrf,
    });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toEqual({ error: "unknown_product", slug: "real-dinosaur" });
    const over = await call(app, "POST", "/api/orders", {
      body: { address: "1 Fossil Way", items: [{ qty: 4, slug: "dig-ticket" }], name: "Ada" },
      cookie,
      csrf,
    });
    expect(over.status).toBe(409);
    expect(await over.json()).toEqual({ error: "insufficient_stock", slug: "dig-ticket" });
    const cumulative = await call(app, "POST", "/api/orders", {
      body: {
        address: "1 Fossil Way",
        items: [
          { qty: 2, slug: "dig-ticket" },
          { qty: 2, slug: "dig-ticket" },
        ],
        name: "Ada",
      },
      cookie,
      csrf,
    });
    expect(cumulative.status).toBe(409);
  });

  it("places an order, decrements stock, and lists it in the history", async () => {
    const app = makeApp();
    const ada = await logIn(app, "ada@saurus.example", "amber");
    const placed = await call(app, "POST", "/api/orders", {
      body: { address: "1 Fossil Way", items: [{ qty: 2, slug: "plush-trex" }], name: "Ada" },
      cookie: ada.cookie,
      csrf: ada.csrf,
    });
    expect(placed.status).toBe(200);
    const order = (await placed.json()) as { id: string; total: number };
    expect(order.id).toBe("order-1");
    expect(order.total).toBe(7600);
    expect(app.ctx.products.find((product) => product.slug === "plush-trex")?.stock).toBe(12);

    const history = await call(app, "GET", "/api/orders", { cookie: ada.cookie });
    const body = (await history.json()) as { orders: { id: string }[] };
    expect(body.orders.map((entry) => entry.id)).toEqual(["order-1"]);

    const kenji = await logIn(app, "kenji@saurus.example", "fern");
    const other = await call(app, "GET", "/api/orders", { cookie: kenji.cookie });
    expect(((await other.json()) as { orders: unknown[] }).orders).toHaveLength(0);
  });
});

describe("admin cache invalidation endpoint", () => {
  it("rejects anonymous callers", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "park-status" },
    });
    expect(response.status).toBe(401);
  });

  it("rejects members", async () => {
    const app = makeApp();
    const kenji = await logIn(app, "kenji@saurus.example", "fern");
    const response = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "park-status" },
      cookie: kenji.cookie,
      csrf: kenji.csrf,
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden" });
  });

  it("rejects admins without CSRF", async () => {
    const app = makeApp();
    const ada = await logIn(app, "ada@saurus.example", "amber");
    const response = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "park-status" },
      cookie: ada.cookie,
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "csrf_failed" });
  });

  it("lets an admin invalidate a tag", async () => {
    const app = makeApp();
    const ada = await logIn(app, "ada@saurus.example", "amber");
    const response = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "park-status" },
      cookie: ada.cookie,
      csrf: ada.csrf,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, tag: "park-status" });
  });
});
