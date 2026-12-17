import { describe, expect, it } from "vitest";
import { call, directSession, logIn, makeApp } from "./test-helpers.ts";

describe("role hierarchy", () => {
  it("lets a viewer sign in and read, but not mutate", async () => {
    const app = makeApp();
    const viewer = await logIn(app, "viewer@console.example", "window-seat");
    const me = await call(app, "GET", "/api/me", { cookie: viewer.cookie });
    expect(await me.json()).toEqual({ id: "u-viewer", name: "Robin Chen", role: "viewer" });
    const profile = await call(app, "POST", "/api/profile", {
      body: { name: "Robin C." },
      cookie: viewer.cookie,
      csrf: viewer.csrf,
    });
    expect(profile.status).toBe(403);
    expect(await profile.json()).toEqual({ error: "forbidden" });
    const status = await call(app, "POST", "/api/records/record-1/status", {
      body: { status: "paused" },
      cookie: viewer.cookie,
      csrf: viewer.csrf,
    });
    expect(status.status).toBe(403);
    const audit = await call(app, "GET", "/api/audit", { cookie: viewer.cookie });
    expect(audit.status).toBe(403);
    const stats = await call(app, "GET", "/api/admin/stats", { cookie: viewer.cookie });
    expect(stats.status).toBe(403);
  });

  it("lets a member change record status but not roles or the full audit log", async () => {
    const app = makeApp();
    const member = await directSession(app, "member@console.example");
    const changed = await call(app, "POST", "/api/records/record-1/status", {
      body: { status: "paused" },
      cookie: member.cookie,
      csrf: member.csrf,
    });
    expect(changed.status).toBe(200);
    expect(await changed.json()).toMatchObject({ id: "record-1", status: "paused" });
    const missing = await call(app, "POST", "/api/records/record-9999/status", {
      body: { status: "paused" },
      cookie: member.cookie,
      csrf: member.csrf,
    });
    expect(missing.status).toBe(404);
    const role = await call(app, "POST", "/api/admin/users/u-viewer/role", {
      body: { role: "member" },
      cookie: member.cookie,
      csrf: member.csrf,
    });
    expect(role.status).toBe(403);
    const fullAudit = await call(app, "GET", "/api/admin/audit", { cookie: member.cookie });
    expect(fullAudit.status).toBe(403);
  });

  it("lets an admin promote and demote other users, never itself", async () => {
    const app = makeApp();
    const admin = await directSession(app, "admin@console.example");
    const promoted = await call(app, "POST", "/api/admin/users/u-viewer/role", {
      body: { role: "member" },
      cookie: admin.cookie,
      csrf: admin.csrf,
    });
    expect(promoted.status).toBe(200);
    expect(await promoted.json()).toEqual({ id: "u-viewer", role: "member" });
    expect(app.ctx.users.find((user) => user.id === "u-viewer")?.role).toBe("member");
    const own = await call(app, "POST", "/api/admin/users/u-admin/role", {
      body: { role: "viewer" },
      cookie: admin.cookie,
      csrf: admin.csrf,
    });
    expect(own.status).toBe(400);
    expect(await own.json()).toEqual({ error: "cannot_change_own_role" });
    const missing = await call(app, "POST", "/api/admin/users/u-nobody/role", {
      body: { role: "member" },
      cookie: admin.cookie,
      csrf: admin.csrf,
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "user_not_found" });
  });
});

describe("role change session reflection", () => {
  it("reflects a demotion in the existing session on the next request", async () => {
    const app = makeApp();
    const member = await logIn(app, "member@console.example", "paper-plane");
    const before = await call(app, "GET", "/api/me", { cookie: member.cookie });
    expect(await before.json()).toMatchObject({ role: "member" });
    const admin = await directSession(app, "admin@console.example");
    const demoted = await call(app, "POST", "/api/admin/users/u-member/role", {
      body: { role: "viewer" },
      cookie: admin.cookie,
      csrf: admin.csrf,
    });
    expect(demoted.status).toBe(200);
    const after = await call(app, "GET", "/api/me", { cookie: member.cookie });
    expect(await after.json()).toMatchObject({ role: "viewer" });
    const profile = await call(app, "POST", "/api/profile", {
      body: { name: "Jamie P." },
      cookie: member.cookie,
      csrf: member.csrf,
    });
    expect(profile.status).toBe(403);
  });
});

describe("audit log", () => {
  it("records login, mutation, and logout events newest first with pagination", async () => {
    const app = makeApp();
    const failed = await call(app, "POST", "/api/login", {
      body: { email: "member@console.example", password: "wrong" },
    });
    expect(failed.status).toBe(401);
    const member = await logIn(app, "member@console.example", "paper-plane");
    await call(app, "POST", "/api/profile", {
      body: { name: "Jamie P." },
      cookie: member.cookie,
      csrf: member.csrf,
    });
    await call(app, "POST", "/api/records/record-2/status", {
      body: { status: "archived" },
      cookie: member.cookie,
      csrf: member.csrf,
    });
    const own = await call(app, "GET", "/api/audit?page=1&perPage=2", { cookie: member.cookie });
    const ownBody = (await own.json()) as {
      items: { action: string; actorId: string }[];
      total: number;
      totalPages: number;
    };
    expect(ownBody.total).toBe(3);
    expect(ownBody.totalPages).toBe(2);
    expect(ownBody.items.map((entry) => entry.action)).toEqual(["record.status", "profile.update"]);
    expect(ownBody.items.every((entry) => entry.actorId === "u-member")).toBe(true);
    const admin = await directSession(app, "admin@console.example");
    const full = await call(app, "GET", "/api/admin/audit?perPage=50", { cookie: admin.cookie });
    const fullBody = (await full.json()) as { items: { action: string }[]; total: number };
    expect(fullBody.total).toBe(4);
    expect(fullBody.items.map((entry) => entry.action)).toEqual([
      "record.status",
      "profile.update",
      "login.success",
      "login.failure",
    ]);
    const ownDefaults = await call(app, "GET", "/api/audit", { cookie: member.cookie });
    expect(((await ownDefaults.json()) as { page: number; perPage: number }).perPage).toBe(10);
    const fullDefaults = await call(app, "GET", "/api/admin/audit", { cookie: admin.cookie });
    expect(((await fullDefaults.json()) as { page: number }).page).toBe(1);
    const fullPageOnly = await call(app, "GET", "/api/admin/audit?page=2", {
      cookie: admin.cookie,
    });
    expect(((await fullPageOnly.json()) as { page: number }).page).toBe(2);
    const stats = await call(app, "GET", "/api/admin/stats", { cookie: admin.cookie });
    expect(await stats.json()).toMatchObject({ auditEntries: 4, records: 240, users: 3 });
    const out = await call(app, "POST", "/api/logout", {
      cookie: member.cookie,
      csrf: member.csrf,
    });
    expect(out.status).toBe(200);
    expect(app.ctx.auditLog.at(-1)?.action).toBe("logout");
  });

  it("exports the audit log as raw CSV for admins only", async () => {
    const app = makeApp();
    const member = await logIn(app, "member@console.example", "paper-plane");
    const denied = await call(app, "GET", "/api/admin/audit/export", { cookie: member.cookie });
    expect(denied.status).toBe(403);
    const admin = await directSession(app, "admin@console.example");
    await call(app, "POST", "/api/admin/cache/invalidate", {
      body: { tag: "console-status" },
      cookie: admin.cookie,
      csrf: admin.csrf,
    });
    const exported = await call(app, "GET", "/api/admin/audit/export", { cookie: admin.cookie });
    expect(exported.status).toBe(200);
    expect(exported.headers.get("content-type")).toContain("text/csv");
    expect(exported.headers.get("content-disposition")).toContain("audit-log.csv");
    const csv = await exported.text();
    expect(csv.startsWith("id,at,actor_id,actor_role,action,target,detail\n")).toBe(true);
    expect(csv).toContain("login.success");
    expect(csv).toContain("cache.invalidate");
    expect(csv).toContain("audit.export");
  });

  it("quotes CSV cells containing commas and quotes", async () => {
    const app = makeApp();
    const admin = await directSession(app, "admin@console.example");
    await call(app, "POST", "/api/profile", {
      body: { name: 'Alex "Al", Morgan' },
      cookie: admin.cookie,
      csrf: admin.csrf,
    });
    const exported = await call(app, "GET", "/api/admin/audit/export", { cookie: admin.cookie });
    expect(await exported.text()).toContain('"Alex ""Al"", Morgan"');
  });

  it("neutralizes spreadsheet formula cells in the CSV export", async () => {
    const app = makeApp();
    const admin = await directSession(app, "admin@console.example");
    for (const name of ["=2+5", " +2+5", "-2+5", "@2+5", "\t=2+5"]) {
      await call(app, "POST", "/api/profile", {
        body: { name },
        cookie: admin.cookie,
        csrf: admin.csrf,
      });
    }
    const exported = await call(app, "GET", "/api/admin/audit/export", { cookie: admin.cookie });
    const csv = await exported.text();
    expect(csv).toContain("'=2+5");
    expect(csv).toContain("' +2+5");
    expect(csv).toContain("'-2+5");
    expect(csv).toContain("'@2+5");
    expect(csv).toContain("'\t=2+5");
    expect(csv).not.toContain(",=2+5");
  });
});

describe("record search over the larger catalog", () => {
  it("matches title, summary, and owner case-insensitively", async () => {
    const app = makeApp();
    const byOwner = await call(app, "GET", "/api/records?q=robin%20chen&perPage=50");
    const ownerBody = (await byOwner.json()) as { total: number };
    expect(ownerBody.total).toBe(77);
    const byTitle = await call(app, "GET", "/api/records?q=VENDOR&perPage=50");
    const titleBody = (await byTitle.json()) as { items: { title: string }[]; total: number };
    expect(titleBody.total).toBeGreaterThan(0);
    expect(titleBody.items.every((item) => item.title.includes("Vendor register"))).toBe(true);
    const none = await call(app, "GET", "/api/records?q=no-such-thing");
    expect(await none.json()).toMatchObject({ items: [], total: 0, totalPages: 0 });
    const combined = await call(app, "GET", "/api/records?q=access&status=active&perPage=50");
    const combinedBody = (await combined.json()) as { items: { status: string }[] };
    expect(combinedBody.items.every((item) => item.status === "active")).toBe(true);
  });
});

describe("session cookie hardening", () => {
  it("issues __Host- prefixed Strict cookies", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/login", {
      body: { email: "admin@console.example", password: "harbor-light" },
    });
    expect(response.status).toBe(200);
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).toContain("__Host-admin_console_session=");
    expect(cookies[0]).toContain("SameSite=Strict");
    expect(cookies[0]).toContain("Secure");
    expect(cookies[0]).toContain("HttpOnly");
    expect(cookies[0]).toContain("Path=/");
    expect(cookies[1]).toContain("__Host-kamski_csrf=");
    expect(cookies[1]).toContain("SameSite=Strict");
    expect(cookies[1]).not.toContain("HttpOnly");
  });
});
