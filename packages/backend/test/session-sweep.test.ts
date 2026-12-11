import { describe, expect, it, vi } from "vite-plus/test";
import { createMemorySessionStore } from "../src/index.ts";

interface Data {
  userId: string;
}

describe("createMemorySessionStore expiry sweep", () => {
  it("sweeps expired entries when another value is set", async () => {
    const store = createMemorySessionStore<Data>(),
      now = vi.spyOn(Date, "now").mockReturnValue(1000);
    try {
      await store.set("a", { userId: "7" }, { ttlSeconds: 1 });
      await store.set("d", { userId: "10" });
      await store.set("c", { userId: "8" }, { ttlSeconds: 10 });
      await store.set("e", { userId: "11" }, { ttlSeconds: 20 });
      now.mockReturnValue(2000);
      await store.set("b", { userId: "9" });
      now.mockReturnValue(1000);
      await expect(store.get("a")).resolves.toBeUndefined();
      await expect(store.get("b")).resolves.toEqual({
        data: { userId: "9" },
        expiresAt: undefined,
      });
      await expect(store.get("c")).resolves.toEqual({ data: { userId: "8" }, expiresAt: 11_000 });
    } finally {
      now.mockRestore();
    }
  });
});
