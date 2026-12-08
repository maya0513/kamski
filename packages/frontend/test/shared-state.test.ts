// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vite-plus/test";
import { sharedState } from "../src/client/shared-state.ts";

describe("sharedState in the browser", () => {
  it("returns the value created for a name, creating it only once", () => {
    const create = vi.fn(() => ({ count: 0 }));
    const first = sharedState("test-counter", create);
    first.count = 41;
    const second = sharedState("test-counter", create);
    expect(second).toBe(first);
    expect(second.count).toBe(41);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("keeps different names independent", () => {
    const a = sharedState("test-a", () => ({ who: "a" }));
    const b = sharedState("test-b", () => ({ who: "b" }));
    expect(a).not.toBe(b);
    expect(a.who).toBe("a");
    expect(b.who).toBe("b");
  });

  it("shares the stored object across separate calls with different creators", () => {
    const stored = sharedState("test-shared", () => ({ items: [] as string[] }));
    stored.items.push("x");
    const again = sharedState<{ items: string[] }>("test-shared", () => {
      throw new Error("must not be called");
    });
    expect(again.items).toEqual(["x"]);
  });
});
