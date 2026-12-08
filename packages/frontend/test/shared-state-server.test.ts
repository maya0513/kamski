import { describe, expect, it, vi } from "vite-plus/test";
import { sharedState } from "../src/client/shared-state.ts";

describe("sharedState outside the browser", () => {
  it("creates a fresh value on every call, so no state leaks between requests", () => {
    const create = vi.fn(() => ({ count: 0 }));
    const first = sharedState("server-counter", create);
    first.count = 41;
    const second = sharedState("server-counter", create);
    expect(second).not.toBe(first);
    expect(second.count).toBe(0);
    expect(create).toHaveBeenCalledTimes(2);
  });
});
