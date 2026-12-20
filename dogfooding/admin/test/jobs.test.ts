import { describe, expect, it } from "vitest";
import { call, logIn, makeApp } from "./test-helpers.ts";

describe("background jobs", () => {
  it("enqueues a stats recompute through the memory queue", async () => {
    const app = makeApp();
    const admin = await logIn(app, "admin@console.example", "harbor-light");
    expect(app.ctx.statsSnapshot.value).toBeNull();
    const response = await call(app, "POST", "/api/admin/jobs", {
      body: { job: "recomputeStats" },
      cookie: admin.cookie,
      csrf: admin.csrf,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { id: string; job: string };
    expect(body.job).toBe("recomputeStats");
    expect(body.id).toBeTruthy();
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    expect(app.ctx.statsSnapshot.value).toMatchObject({ records: 240, users: 3 });
    const stats = await call(app, "GET", "/api/admin/stats", { cookie: admin.cookie });
    const statsBody = (await stats.json()) as { snapshot: { records: number } | null };
    expect(statsBody.snapshot?.records).toBe(240);
  });

  it("enqueues an audit log prune with its payload", async () => {
    const app = makeApp();
    const admin = await logIn(app, "admin@console.example", "harbor-light");
    const response = await call(app, "POST", "/api/admin/jobs", {
      body: { job: "pruneAuditLog" },
      cookie: admin.cookie,
      csrf: admin.csrf,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { id: string; job: string };
    expect(body.job).toBe("pruneAuditLog");
    expect(body.id).toBeTruthy();
  });

  it("rejects an unknown job name", async () => {
    const app = makeApp();
    const admin = await logIn(app, "admin@console.example", "harbor-light");
    const response = await call(app, "POST", "/api/admin/jobs", {
      body: { job: "explode" },
      cookie: admin.cookie,
      csrf: admin.csrf,
    });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: "unknown_job" });
  });

  it("rejects anonymous job enqueue", async () => {
    const app = makeApp();
    const response = await call(app, "POST", "/api/admin/jobs", {
      body: { job: "recomputeStats" },
    });
    expect(response.status).toBe(401);
  });
});
