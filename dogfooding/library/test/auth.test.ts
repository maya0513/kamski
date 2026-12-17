import { describe, expect, it } from "vitest";
import { librarianRequirement, memberRequirement, sessionRequirement } from "../server/auth.ts";
import { authedRequest, call, logIn, makeApp } from "./test-helpers.ts";

describe("login endpoint", () => {
  it("rejects a wrong password and an unknown email", async () => {
    const app = makeApp();
    const wrong = await call(app, "POST", "/api/login", {
      body: { email: "mina@library.example", password: "wrong" },
    });
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({ error: "invalid_credentials" });
    const unknown = await call(app, "POST", "/api/login", {
      body: { email: "nobody@library.example", password: "reading-card" },
    });
    expect(unknown.status).toBe(401);
  });

  it("rejects a malformed body", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/login", {
      body: { email: "a@", password: "reading-card" },
    });
    expect(response.status).toBe(400);
  });

  it("logs in a librarian and issues session and CSRF cookies", async () => {
    const app = makeApp();
    const librarian = await logIn(app, "librarian@library.example", "quiet-stacks");
    expect(librarian.cookie).toContain("library_session=");
    expect(librarian.csrf).not.toBe("");
    const me = await call(app, "GET", "/api/me", { cookie: librarian.cookie });
    expect(await me.json()).toEqual({ id: "u-librarian", name: "June Park", role: "librarian" });
  });

  it("logs out and destroys the session", async () => {
    const app = makeApp();
    const mina = await logIn(app, "mina@library.example", "reading-card");
    const out = await call(app, "POST", "/api/logout", {
      cookie: mina.cookie,
      csrf: mina.csrf,
    });
    expect(out.status).toBe(200);
    expect(await out.json()).toEqual({ ok: true });
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await call(app, "GET", "/api/me", { cookie: mina.cookie })).status).toBe(401);
  });

  it("rate limits repeated failures per email", async () => {
    const app = makeApp();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await call(app, "POST", "/api/login", {
        body: { email: "mina@library.example", password: "wrong" },
      });
      expect(response.status).toBe(401);
    }
    const limited = await call(app, "POST", "/api/login", {
      body: { email: "mina@library.example", password: "reading-card" },
    });
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: "rate_limited" });
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    const other = await call(app, "POST", "/api/login", {
      body: { email: "theo@library.example", password: "reading-card" },
    });
    expect(other.status).toBe(200);
  });
});

describe("authorization layers", () => {
  it("rejects anonymous callers from account and desk endpoints", async () => {
    const app = makeApp();
    expect((await call(app, "GET", "/api/me")).status).toBe(401);
    expect((await call(app, "GET", "/api/my/loans")).status).toBe(401);
    expect((await call(app, "GET", "/api/desk")).status).toBe(401);
    const borrow = await call(app, "POST", "/api/books/slow-roads/borrow");
    expect(borrow.status).toBe(401);
  });

  it("rejects mutations without CSRF", async () => {
    const app = makeApp();
    const mina = await logIn(app, "mina@library.example", "reading-card");
    const response = await call(app, "POST", "/api/books/slow-roads/borrow", {
      cookie: mina.cookie,
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "csrf_failed" });
  });

  it("resolves role requirements in isolation", async () => {
    const app = makeApp();
    const anonymous = await sessionRequirement.resolve(
      new Request("http://localhost/api/desk"),
      app.ctx,
      [],
    );
    expect(anonymous.ok).toBe(false);
    if (!anonymous.ok) {
      expect(anonymous.response.status).toBe(401);
    }
    const mina = await logIn(app, "mina@library.example", "reading-card");
    const minaSession = await sessionRequirement.resolve(
      authedRequest("/api/desk", mina.cookie),
      app.ctx,
      [],
    );
    expect(minaSession.ok).toBe(true);
    const memberResult = await memberRequirement.resolve(
      authedRequest("/api/desk", mina.cookie),
      app.ctx,
      minaSession.ok ? [minaSession.value] : [],
    );
    expect(memberResult.ok).toBe(true);
    const deskResult = await librarianRequirement.resolve(
      authedRequest("/api/desk", mina.cookie),
      app.ctx,
      minaSession.ok ? [minaSession.value] : [],
    );
    expect(deskResult.ok).toBe(false);
    if (!deskResult.ok) {
      expect(deskResult.response.status).toBe(403);
    }
    const librarian = await logIn(app, "librarian@library.example", "quiet-stacks");
    const librarianSession = await sessionRequirement.resolve(
      authedRequest("/api/desk", librarian.cookie),
      app.ctx,
      [],
    );
    const librarianResult = await librarianRequirement.resolve(
      authedRequest("/api/desk", librarian.cookie),
      app.ctx,
      librarianSession.ok ? [librarianSession.value] : [],
    );
    expect(librarianResult.ok).toBe(true);
    if (librarianResult.ok) {
      expect(librarianResult.value.data.role).toBe("librarian");
    }
  });
});
