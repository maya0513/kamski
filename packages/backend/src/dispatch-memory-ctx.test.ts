import { describe, expect, it } from "vite-plus/test";
import { createMemoryCtx } from "../../../scripts/test-helpers/memory-ctx.ts";

describe("createMemoryCtx", () => {
  it("creates, gets and lists users in memory", async () => {
    const ctx = createMemoryCtx(),
      first = await ctx.db.users.create({ age: 20, name: "aya" }),
      second = await ctx.db.users.create({ age: 30, name: "rin" });
    expect(first).toEqual({ age: 20, id: "1", name: "aya" });
    expect(second.id).toBe("2");
    await expect(ctx.db.users.get("1")).resolves.toEqual(first);
    await expect(ctx.db.users.get("missing")).resolves.toBeUndefined();
    await expect(ctx.db.users.list()).resolves.toEqual([first, second]);
  });
});
