import { describe, expect, it } from "vitest";
import { adminRequirement, sessionRequirement } from "../server/auth.ts";
import { authedRequest, call, logIn, makeApp } from "./test-helpers.ts";

describe("login endpoint", () => {
  it("rejects a wrong password", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/login", {
      body: { email: "admin@console.example", password: "wrong" },
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "invalid_credentials" });
  });

  it("rejects an unknown email", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/login", {
      body: { email: "nobody@console.example", password: "harbor-light" },
    });
    expect(response.status).toBe(401);
  });

  it("rejects a malformed body", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/login", {
      body: { email: "a@", password: "harbor-light" },
    });
    expect(response.status).toBe(400);
  });

  it("logs in an administrator and issues session and CSRF cookies", async () => {
    const app = makeApp();
    const admin = await logIn(app, "admin@console.example", "harbor-light");
    expect(admin.cookie).toContain("__Host-admin_console_session=");
    expect(admin.csrf).not.toBe("");
    const me = await call(app, "GET", "/api/me", { cookie: admin.cookie });
    expect(await me.json()).toEqual({ id: "u-admin", name: "Alex Morgan", role: "admin" });
  });

  it("logs out and destroys the session", async () => {
    const app = makeApp();
    const member = await logIn(app, "member@console.example", "paper-plane");
    const out = await call(app, "POST", "/api/logout", {
      cookie: member.cookie,
      csrf: member.csrf,
    });
    expect(out.status).toBe(200);
    expect(await out.json()).toEqual({ ok: true });
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await call(app, "GET", "/api/me", { cookie: member.cookie })).status).toBe(401);
  });
});

describe("admin endpoints", () => {
  it("rejects anonymous callers from stats and invalidation", async () => {
    const app = makeApp();
    expect((await call(app, "GET", "/api/admin/stats")).status).toBe(401);
    const invalidate = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "console-status" },
    });
    expect(invalidate.status).toBe(401);
  });

  it("rejects members from stats and invalidation", async () => {
    const app = makeApp();
    const member = await logIn(app, "member@console.example", "paper-plane");
    const stats = await call(app, "GET", "/api/admin/stats", { cookie: member.cookie });
    expect(stats.status).toBe(403);
    expect(await stats.json()).toEqual({ error: "forbidden" });
    const invalidate = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "console-status" },
      cookie: member.cookie,
      csrf: member.csrf,
    });
    expect(invalidate.status).toBe(403);
    expect(await invalidate.json()).toEqual({ error: "forbidden" });
  });

  it("rejects admins without CSRF on invalidation", async () => {
    const app = makeApp();
    const admin = await logIn(app, "admin@console.example", "harbor-light");
    const response = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "console-status" },
      cookie: admin.cookie,
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "csrf_failed" });
  });

  it("lets an admin read hook statistics", async () => {
    const app = makeApp();
    await call(app, "GET", "/api/health");
    const admin = await logIn(app, "admin@console.example", "harbor-light");
    const response = await call(app, "GET", "/api/admin/stats", { cookie: admin.cookie });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      errors: number;
      log: string[];
      records: number;
      requests: number;
      responses: number;
      users: number;
    };
    expect(body.records).toBe(240);
    expect(body.users).toBe(3);
    expect(body.errors).toBe(0);
    expect(body.requests).toBeGreaterThanOrEqual(3);
    expect(body.responses).toBeGreaterThanOrEqual(2);
    expect(body.log).toContain("GET /api/health -> 200");
  });

  it("lets an admin invalidate a cache tag", async () => {
    const app = makeApp();
    const admin = await logIn(app, "admin@console.example", "harbor-light");
    const response = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "console-status" },
      cookie: admin.cookie,
      csrf: admin.csrf,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, tag: "console-status" });
  });

  it("rejects an empty invalidation tag", async () => {
    const app = makeApp();
    const admin = await logIn(app, "admin@console.example", "harbor-light");
    const response = await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "" },
      cookie: admin.cookie,
      csrf: admin.csrf,
    });
    expect(response.status).toBe(400);
  });
});

describe("admin requirement in isolation", () => {
  it("rejects requests without a session at its session dependency", async () => {
    const app = makeApp();
    const result = await sessionRequirement.resolve(
      new Request("http://localhost/api/admin/stats"),
      app.ctx,
      [],
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(401);
    }
  });

  it("rejects members and accepts admins", async () => {
    const app = makeApp();
    const member = await logIn(app, "member@console.example", "paper-plane");
    const memberSession = await sessionRequirement.resolve(
      authedRequest("/api/admin/stats", member.cookie),
      app.ctx,
      [],
    );
    expect(memberSession.ok).toBe(true);
    const memberResult = await adminRequirement.resolve(
      authedRequest("/api/admin/stats", member.cookie),
      app.ctx,
      memberSession.ok ? [memberSession.value] : [],
    );
    expect(memberResult.ok).toBe(false);
    if (!memberResult.ok) {
      expect(memberResult.response.status).toBe(403);
    }
    const admin = await logIn(app, "admin@console.example", "harbor-light");
    const adminSession = await sessionRequirement.resolve(
      authedRequest("/api/admin/stats", admin.cookie),
      app.ctx,
      [],
    );
    expect(adminSession.ok).toBe(true);
    const adminResult = await adminRequirement.resolve(
      authedRequest("/api/admin/stats", admin.cookie),
      app.ctx,
      adminSession.ok ? [adminSession.value] : [],
    );
    expect(adminResult.ok).toBe(true);
    if (adminResult.ok) {
      expect(adminResult.value.data.role).toBe("admin");
    }
  });
});
