import { describe, expect, it } from "vitest";
import { todayIso } from "../server/circulation.ts";
import { books as seedBooks, users as seedUsers } from "../server/data.ts";
import config from "../kamski.config.ts";
import serverDeclaration34, { createCtx } from "../kamski.server.ts";

const pageCacheStore = serverDeclaration34.pageCacheStore as NonNullable<
  typeof serverDeclaration34.pageCacheStore
>;
describe("app config", () => {
  it("declares the title, OpenAPI document, CSP, and Cloudflare bindings", () => {
    expect(config.title).toBe("Maple Street Library");
    expect(config.site).toBe("https://maple-street-library.example");
    expect(config.swapNavigation).toBe(true);
    expect(config.openapi?.title).toBe("Maple Street Library API");
    expect(config.openapi?.version).toBe("0.1.0");
    expect(config.cloudflare?.kvBindings).toEqual(["PAGE_CACHE"]);
    expect(config.cloudflare?.crons).toEqual(["0 9 * * *"]);
    expect(config.cloudflare?.queueBindings).toEqual(["JOBS"]);
    expect(config.cloudflare?.d1Bindings).toBeUndefined();
    expect(config.csp).toEqual({ directives: { "frame-ancestors": ["'none'"] } });
  });
});

describe("createCtx", () => {
  it("deep-copies seed data and seeds circulation relative to the fixed today", () => {
    const ctx = createCtx(undefined, undefined, "2026-12-13");
    expect(ctx.books).toHaveLength(18);
    expect(ctx.users).toHaveLength(3);
    expect(ctx.today()).toBe("2026-12-13");
    expect(ctx.circulation.loans[0]?.dueAt).toBe("2026-12-07");
    const first = ctx.books[0];
    if (first === undefined) {
      throw new Error("expected a book");
    }
    first.title = "Mutated";
    expect(seedBooks[0]?.title).toBe("The Last Ferry");
    const user = ctx.users[0];
    if (user === undefined) {
      throw new Error("expected a user");
    }
    user.name = "Mutated";
    expect(seedUsers[0]?.name).toBe("June Park");
    expect(createCtx(undefined, undefined, "2026-12-13").books[0]?.title).toBe("The Last Ferry");
  });

  it("uses the real today when none is fixed", () => {
    const ctx = createCtx();
    expect(ctx.today()).toBe(todayIso());
    expect(ctx.site).toBeUndefined();
    expect(createCtx(undefined, { site: config.site }).site).toBe(config.site);
  });

  it("provides a page cache store declaration", () => {
    if (typeof pageCacheStore !== "function") {
      throw new Error("expected a page cache store factory");
    }
    const store = pageCacheStore(undefined);
    expect(store).toBeDefined();
  });
});
