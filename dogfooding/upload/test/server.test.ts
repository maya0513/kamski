import { describe, expect, it } from "vitest";
import { seedPosts } from "../data.server.ts";
import config from "../kamski.config.ts";
import { createCtx } from "../kamski.server.ts";

describe("app config", () => {
  it("declares the site, client navigation, and the sessions D1 binding only", () => {
    expect(config.title).toBe("Photo Desk");
    expect(config.site).toBe("https://photodesk.example");
    expect(config.clientNavigation).toBe(true);
    expect(config.cloudflare?.d1Bindings).toEqual(["DB"]);
    expect(config.cloudflare?.kvBindings).toBeUndefined();
  });
});

describe("createCtx", () => {
  it("copies the seed data so apps cannot mutate the seeds", () => {
    const ctx = createCtx();
    expect(ctx.posts).toHaveLength(2);
    expect(ctx.users).toHaveLength(2);
    expect(ctx.counters.nextPostSeq).toBe(3);
    const first = ctx.posts[0];
    if (first === undefined) {
      throw new Error("expected a seed post");
    }
    first.title = "Mutated";
    expect(seedPosts[0]?.title).toBe("Harbor at dawn");
    const other = createCtx();
    expect(other.posts[0]?.title).toBe("Harbor at dawn");
  });
});
