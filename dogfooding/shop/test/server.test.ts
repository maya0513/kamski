import { describe, expect, it } from "vitest";
import { products as seedProducts } from "../server/data.ts";
import config from "../kamski.config.ts";
import serverDeclaration25 from "../kamski.server.ts";
import { bindSessionEnv, sessionStore } from "../server/sessions.ts";
import { bindingSummary } from "@kamski-js/frontend";
import { testPlatform } from "../server/env.ts";
import { makeCtx } from "./test-helpers.ts";
import { jobs } from "../server/jobs.ts";

const pageCacheStore = serverDeclaration25.pageCacheStore as NonNullable<
  typeof serverDeclaration25.pageCacheStore
>;
describe("app config", () => {
  it("declares the site, swap navigation, OpenAPI, and the Workers bindings", () => {
    expect(config.title).toBe("Corner Shop");
    expect(config.site).toBe("https://corner-shop.example");
    expect(config.swapNavigation).toBe(true);
    expect(config.openapi?.title).toBe("Corner Shop API");
    expect(bindingSummary(serverDeclaration25.bindings)).toEqual([
      { kind: "d1", name: "DB" },
      { kind: "kv", name: "PAGE_CACHE" },
    ]);
    expect(serverDeclaration25.jobs).toBeDefined();
  });

  it("keeps no dead letter queue for the mail drain job", () => {
    expect(jobs.queue.workers).toMatchObject({
      binding: "JOBS",
      consumer: { batchSize: 1, deadLetterQueue: false, maxConcurrency: 1 },
      transport: "cloudflare",
    });
  });
});

describe("createCtx", () => {
  it("copies the seed data so apps cannot mutate the seeds", () => {
    const ctx = makeCtx();
    expect(ctx.products).toHaveLength(6);
    expect(ctx.users).toHaveLength(2);
    expect(ctx.counters).toEqual({ noticeVisitors: 0 });
    const first = ctx.products[0];
    if (first === undefined) {
      throw new Error("expected a product");
    }
    first.stock = 999;
    expect(seedProducts[0]?.stock).toBe(14);
    const other = makeCtx();
    expect(other.products[0]?.stock).toBe(14);
  });

  it("carries the site the framework resolved from the config declaration", () => {
    expect(makeCtx({}, { site: config.site }).site).toBe("https://corner-shop.example");
    expect(makeCtx().site).toBeUndefined();
  });
});

describe("storage declarations", () => {
  it("binds no env on Node and reads the SQLite session store", async () => {
    expect(bindSessionEnv(undefined)).toBeUndefined();
    expect(await sessionStore.get("no-such-session")).toBeUndefined();
  });

  it("declares a SQLite page cache store on the same database file", async () => {
    if (typeof pageCacheStore !== "function") {
      throw new Error("expected a page cache store declaration function");
    }
    const store = pageCacheStore(testPlatform());
    await store.invalidateTags(["test-only-tag"]);
    expect(store).toBeDefined();
  });
});
