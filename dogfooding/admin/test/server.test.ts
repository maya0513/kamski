import { afterEach, describe, expect, it, vi } from "vitest";
import { healthResponse, requestSnapshot } from "@kamski-js/backend";
import { records as seedRecords, users as seedUsers } from "../server/data.ts";
import config from "../kamski.config.ts";
import serverDeclaration3, { createCtx } from "../kamski.server.ts";
import { makeApp } from "./test-helpers.ts";

const hooks = serverDeclaration3.hooks as NonNullable<typeof serverDeclaration3.hooks>;
const pageCacheStore = serverDeclaration3.pageCacheStore as NonNullable<
  typeof serverDeclaration3.pageCacheStore
>;
describe("app config", () => {
  it("declares the title, OpenAPI document, and D1 and KV bindings", () => {
    expect(config.title).toBe("Admin Console");
    expect(config.site).toBe("https://admin-console.example");
    expect(config.siteOverrideEnv).toBe("ORIGIN");
    expect(config.swapNavigation).toBe(true);
    expect(config.openapi?.title).toBe("Admin Console API");
    expect(config.openapi?.version).toBe("0.1.0");
    expect(config.cloudflare?.d1Bindings).toEqual(["DB"]);
    expect(config.cloudflare?.kvBindings).toEqual(["AUTH_STATE"]);
  });
});

describe("createCtx", () => {
  it("deep-copies the seed data so apps cannot mutate the seeds", () => {
    const ctx = createCtx();
    expect(ctx.records).toHaveLength(240);
    expect(ctx.users).toHaveLength(3);
    expect(ctx.counters.statusViews).toBe(0);
    const first = ctx.records[0];
    if (first === undefined) {
      throw new Error("expected a record");
    }
    first.title = "Mutated";
    expect(seedRecords[0]?.title).toBe("Access review");
    const user = ctx.users[0];
    if (user === undefined) {
      throw new Error("expected a user");
    }
    user.name = "Mutated";
    expect(seedUsers[0]?.name).toBe("Alex Morgan");
    expect(createCtx().records[0]?.title).toBe("Access review");
  });

  it("provides a page cache store declaration", () => {
    if (typeof pageCacheStore !== "function") {
      throw new Error("expected a page cache store factory");
    }
    const store = pageCacheStore(undefined);
    expect(store).toBeDefined();
  });
});

describe("ADMIN_EMAIL override", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("replaces the admin email when ADMIN_EMAIL is set", () => {
    vi.stubEnv("ADMIN_EMAIL", "  maya@example.com ");
    const ctx = createCtx();
    expect(ctx.users.find((user) => user.role === "admin")?.email).toBe("maya@example.com");
    expect(ctx.users.find((user) => user.role === "member")?.email).toBe("member@console.example");
    expect(seedUsers[0]?.email).toBe("admin@console.example");
  });

  it("keeps the seed admin email when ADMIN_EMAIL is empty", () => {
    vi.stubEnv("ADMIN_EMAIL", "");
    expect(createCtx().users[0]?.email).toBe("admin@console.example");
  });

  it("rejects a value that is not an email address", () => {
    vi.stubEnv("ADMIN_EMAIL", "not-an-email");
    expect(() => createCtx()).toThrow("ADMIN_EMAIL must be an email address");
  });

  it("rejects an email that belongs to another console user", () => {
    vi.stubEnv("ADMIN_EMAIL", "Member@console.example");
    expect(() => createCtx()).toThrow(
      "ADMIN_EMAIL must differ from the other console users' email addresses",
    );
  });
});

describe("environment declaration", () => {
  it("resolves typed values with development defaults", () => {
    const ctx = createCtx();
    expect(ctx.env.ADMIN_EMAIL).toBeUndefined();
    expect(ctx.env.APP_ENV).toBe("development");
    expect(ctx.env.LOG_LEVEL).toBe("info");
    expect(ctx.env.SESSION_SECRET.length).toBeGreaterThanOrEqual(32);
  });
});

describe("health declaration", () => {
  it("answers liveness and readiness from the ctx", async () => {
    const declaration = serverDeclaration3.health;
    if (declaration === undefined) {
      throw new Error("expected a health declaration");
    }
    const ctx = createCtx();
    const live = await healthResponse(
      declaration,
      new Request("http://localhost/healthz"),
      () => ctx,
    );
    expect(live?.status).toBe(200);
    const ready = await healthResponse(
      declaration,
      new Request("http://localhost/readyz"),
      () => ctx,
    );
    expect(ready?.status).toBe(200);
    await expect(ready?.json()).resolves.toMatchObject({
      checks: { records: { ok: true }, users: { ok: true } },
      status: "ok",
    });
    expect(serverDeclaration3.lifecycle?.drainTimeoutMs).toBe(5000);
    expect(serverDeclaration3.lifecycle?.shuttingDown).toBe(false);
  });
});

describe("observation hooks", () => {
  it("counts requests, responses, and errors on the ctx it is handed", () => {
    const ctx = makeApp().ctx;
    const request = requestSnapshot(new Request("http://localhost/api/health?x=1"));
    hooks.onRequest?.(request, ctx);
    hooks.onRequest?.(request, ctx);
    expect(ctx.hookStats.requests).toBe(2);
    hooks.onResponse?.({ durationMs: 1, headers: new Headers(), status: 200 }, request, ctx);
    expect(ctx.hookStats.responses).toBe(1);
    expect(ctx.responseLog[0]).toBe("GET /api/health -> 200");
    hooks.onError?.(new Error("boom"), request, ctx);
    expect(ctx.hookStats.errors).toBe(1);
    expect(ctx.responseLog[0]).toBe("ERROR GET /api/health");
  });

  it("keeps only the newest thirty log lines", () => {
    const ctx = makeApp().ctx;
    const request = requestSnapshot(new Request("http://localhost/api/health"));
    for (let i = 0; i < 35; i += 1) {
      hooks.onResponse?.({ durationMs: 1, headers: new Headers(), status: 200 + i }, request, ctx);
    }
    expect(ctx.responseLog).toHaveLength(30);
    expect(ctx.responseLog[0]).toBe("GET /api/health -> 234");
  });

  it("keeps observation state separate between ctx instances", () => {
    const first = makeApp().ctx;
    const second = makeApp().ctx;
    const request = requestSnapshot(new Request("http://localhost/api/health"));
    hooks.onRequest?.(request, first);
    expect(first.hookStats.requests).toBe(1);
    expect(second.hookStats.requests).toBe(0);
    expect(second.responseLog).toEqual([]);
  });

  it("records structured logs, metrics, and spans with the request id", () => {
    const ctx = makeApp().ctx;
    const request = requestSnapshot(
      new Request("http://localhost/api/health", { headers: { "x-request-id": "admin-1" } }),
    );
    hooks.onRequest?.(request, ctx);
    hooks.onResponse?.({ durationMs: 2, headers: new Headers(), status: 200 }, request, ctx);
    expect(ctx.observability.logger.records[0]).toMatchObject({
      event: "http.request.completed",
      path: "/api/health",
      requestId: "admin-1",
      route: "unmatched",
      status: 200,
      transport: "fetch",
    });
    expect(ctx.observability.metrics.snapshot().counters).toContainEqual({
      labels: { method: "GET", route: "unmatched", status: "200", transport: "fetch" },
      name: "http_requests_total",
      value: 1,
    });
    expect(ctx.observability.tracer.spans[0]?.attributes.requestId).toBe("admin-1");
  });
});
