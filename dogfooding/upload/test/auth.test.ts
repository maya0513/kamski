import { describe, expect, it } from "vitest";
import { call, logIn, makeApp } from "./test-helpers.ts";

describe("login and session endpoints", () => {
  it("rejects a wrong password", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/login", {
      body: { email: "editor@photodesk.example", password: "wrong" },
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "invalid_credentials" });
  });

  it("rejects an unknown email", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/login", {
      body: { email: "nobody@photodesk.example", password: "darkroom" },
    });
    expect(response.status).toBe(401);
  });

  it("rejects a malformed body", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/login", {
      body: { email: "a@", password: "darkroom" },
    });
    expect(response.status).toBe(400);
  });

  it("logs in and identifies the user via /api/me", async () => {
    const app = makeApp();
    const { cookie } = await logIn(app, "editor@photodesk.example", "darkroom");
    expect(cookie).toContain("photodesk_session=");
    const me = await call(app, "GET", "/api/me", { cookie });
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ id: "u-mina", name: "Mina Hart", role: "editor" });
  });

  it("rejects /api/me without a session", async () => {
    const app = makeApp();
    const me = await call(app, "GET", "/api/me");
    expect(me.status).toBe(401);
  });

  it("rejects logout without a CSRF token", async () => {
    const app = makeApp();
    const { cookie } = await logIn(app, "contributor@photodesk.example", "aperture");
    const out = await call(app, "POST", "/api/logout", { cookie });
    expect(out.status).toBe(403);
    expect(await out.json()).toEqual({ error: "csrf_failed" });
  });

  it("logs out and destroys the session", async () => {
    const app = makeApp();
    const { cookie, csrf } = await logIn(app, "contributor@photodesk.example", "aperture");
    const out = await call(app, "POST", "/api/logout", { cookie, csrf });
    expect(out.status).toBe(200);
    expect(await out.json()).toEqual({ ok: true });
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    const me = await call(app, "GET", "/api/me", { cookie });
    expect(me.status).toBe(401);
  });
});
