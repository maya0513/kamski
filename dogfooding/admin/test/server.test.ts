import { describe, expect, it } from "vitest";
import { records as seedRecords, users as seedUsers } from "../data.server.ts";
import config from "../kamski.config.ts";
import serverDeclaration3, { createCtx } from "../kamski.server.ts";

const hooks = serverDeclaration3.hooks as NonNullable<typeof serverDeclaration3.hooks>;
const pageCacheStore = serverDeclaration3.pageCacheStore as NonNullable<
  typeof serverDeclaration3.pageCacheStore
>;
describe("app config", () => {
  it("declares the title, OpenAPI document, and D1 bindings", () => {
    expect(config.title).toBe("Admin Console");
    expect(config.site).toBe("https://admin-console.example");
    expect(config.clientNavigation).toBe(true);
    expect(config.openapi?.title).toBe("Admin Console API");
    expect(config.openapi?.version).toBe("0.1.0");
    expect(config.cloudflare?.d1Bindings).toEqual(["DB"]);
    expect(config.cloudflare?.kvBindings).toBeUndefined();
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

describe("observation hooks", () => {
  it("counts requests, responses, and errors on the ctx it is handed", () => {
    const ctx = createCtx();
    const request = new Request("http://localhost/api/health?x=1");
    hooks.onRequest?.(request, ctx);
    hooks.onRequest?.(request, ctx);
    expect(ctx.hookStats.requests).toBe(2);
    hooks.onResponse?.(new Response(null, { status: 200 }), request, ctx);
    expect(ctx.hookStats.responses).toBe(1);
    expect(ctx.responseLog[0]).toBe("GET /api/health -> 200");
    hooks.onError?.(new Error("boom"), request, ctx);
    expect(ctx.hookStats.errors).toBe(1);
    expect(ctx.responseLog[0]).toBe("ERROR GET /api/health");
  });

  it("keeps only the newest thirty log lines", () => {
    const ctx = createCtx();
    const request = new Request("http://localhost/api/health");
    for (let i = 0; i < 35; i += 1) {
      hooks.onResponse?.(new Response(null, { status: 200 + i }), request, ctx);
    }
    expect(ctx.responseLog).toHaveLength(30);
    expect(ctx.responseLog[0]).toBe("GET /api/health -> 234");
  });

  it("keeps observation state separate between ctx instances", () => {
    const first = createCtx();
    const second = createCtx();
    const request = new Request("http://localhost/api/health");
    hooks.onRequest?.(request, first);
    expect(first.hookStats.requests).toBe(1);
    expect(second.hookStats.requests).toBe(0);
    expect(second.responseLog).toEqual([]);
  });
});
