import { describe, expect, it } from "vitest";
import { call, logIn, makeApp } from "./test-helpers.ts";

describe("public endpoints", () => {
  it("reports console sizes from the health endpoint", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ records: 240, status: "ok", users: 3 });
  });

  it("answers 404 for unknown paths", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/nope");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found" });
  });

  it("defaults records to page 1 with three per page", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/records");
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      items: { id: string }[];
      page: number;
      perPage: number;
      total: number;
      totalPages: number;
    };
    expect(body.page).toBe(1);
    expect(body.perPage).toBe(3);
    expect(body.total).toBe(240);
    expect(body.totalPages).toBe(80);
    expect(body.items.map((item) => item.id)).toEqual(["record-1", "record-2", "record-3"]);
  });

  it("pages through the records", async () => {
    const app = makeApp();
    const page2 = await call(app, "GET", "/api/records?page=2&perPage=4");
    const body2 = (await page2.json()) as { items: { id: string }[] };
    expect(body2.items.map((item) => item.id)).toEqual([
      "record-5",
      "record-6",
      "record-7",
      "record-8",
    ]);
    const last = await call(app, "GET", "/api/records?page=60&perPage=4");
    const bodyLast = (await last.json()) as {
      items: { id: string }[];
      total: number;
      totalPages: number;
    };
    expect(bodyLast.items.map((item) => item.id)).toEqual([
      "record-237",
      "record-238",
      "record-239",
      "record-240",
    ]);
    expect(bodyLast.total).toBe(240);
    expect(bodyLast.totalPages).toBe(60);
    const beyond = await call(app, "GET", "/api/records?page=61&perPage=4");
    const bodyBeyond = (await beyond.json()) as { items: unknown[] };
    expect(bodyBeyond.items).toEqual([]);
  });

  it("filters records by status before paginating", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/records?status=active&perPage=2&page=2");
    const body = (await response.json()) as { items: { id: string }[]; total: number };
    expect(body.total).toBe(82);
    expect(body.items.map((item) => item.id)).toEqual(["record-4", "record-6"]);
    const archived = await call(app, "GET", "/api/records?status=archived");
    expect(((await archived.json()) as { total: number }).total).toBe(79);
  });

  it("rejects out-of-range pagination and unknown statuses", async () => {
    const app = makeApp();
    expect((await call(app, "GET", "/api/records?page=0")).status).toBe(400);
    expect((await call(app, "GET", "/api/records?perPage=51")).status).toBe(400);
    expect((await call(app, "GET", "/api/records?page=two")).status).toBe(400);
    expect((await call(app, "GET", "/api/records?status=deleted")).status).toBe(400);
  });

  it("returns one record by id and 404 for an unknown id", async () => {
    const app = makeApp();
    const response = await call(app, "GET", "/api/records/record-4");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { id: string; title: string };
    expect(body.id).toBe("record-4");
    expect(body.title).toBe("Escalation contacts");
    const missing = await call(app, "GET", "/api/records/record-9999");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "record_not_found" });
  });
});

describe("authenticated endpoints", () => {
  it("rejects /api/me without a session", async () => {
    const app = makeApp();
    expect((await call(app, "GET", "/api/me")).status).toBe(401);
  });

  it("identifies a signed-in member via /api/me", async () => {
    const app = makeApp();
    const member = await logIn(app, "member@console.example", "paper-plane");
    const me = await call(app, "GET", "/api/me", { cookie: member.cookie });
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ id: "u-member", name: "Jamie Park", role: "member" });
  });

  it("requires CSRF for profile updates and logout", async () => {
    const app = makeApp();
    const admin = await logIn(app, "admin@console.example", "harbor-light");
    const profile = await call(app, "POST", "/api/profile", {
      body: { name: "Alex M." },
      cookie: admin.cookie,
    });
    expect(profile.status).toBe(403);
    expect(await profile.json()).toEqual({ error: "csrf_failed" });
    const logout = await call(app, "POST", "/api/logout", { cookie: admin.cookie });
    expect(logout.status).toBe(403);
  });

  it("updates the display name in the session and the user record", async () => {
    const app = makeApp();
    const admin = await logIn(app, "admin@console.example", "harbor-light");
    app.ctx.responseLog.splice(0, app.ctx.responseLog.length, ...Array.from({ length: 29 }, (_, index) => `line ${index}`));
    const response = await call(app, "POST", "/api/profile", {
      body: { name: "Alex M." },
      cookie: admin.cookie,
      csrf: admin.csrf,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ name: "Alex M." });
    expect(app.ctx.users.find((user) => user.id === "u-admin")?.name).toBe("Alex M.");
    await app.client.drainAfter(1000);
    expect(app.ctx.responseLog).toHaveLength(30);
    expect(app.ctx.responseLog[0]).toContain("profile updated");
    const profileLog = app.ctx.observability.logger.records.find(
      (record) => record.event === "profile.updated",
    );
    expect(profileLog).toMatchObject({ route: "/api/profile", transport: "fetch" });
    expect(profileLog?.traceId).toMatch(/^[0-9a-f]{32}$/u);
    const me = await call(app, "GET", "/api/me", { cookie: admin.cookie });
    expect(((await me.json()) as { name: string }).name).toBe("Alex M.");
  });

  it("rejects a session whose user record is gone", async () => {
    const app = makeApp();
    const { session, setCookie } = await app.ctx.sessions.createSession({
      name: "Ghost",
      role: "member",
      userId: "u-ghost",
      version: 1,
    });
    const csrf = await app.ctx.sessions.issueCsrfToken(session.id);
    const response = await call(app, "POST", "/api/profile", {
      body: { name: "Ghost Renamed" },
      cookie: setCookie.split(";")[0] as string,
      csrf,
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });

  it("rejects an empty profile name", async () => {
    const app = makeApp();
    const admin = await logIn(app, "admin@console.example", "harbor-light");
    const response = await call(app, "POST", "/api/profile", {
      body: { name: "" },
      cookie: admin.cookie,
      csrf: admin.csrf,
    });
    expect(response.status).toBe(400);
  });
});
