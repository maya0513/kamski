import { describe, expect, it, vi } from "vitest";

describe("session version lookup binding", () => {
  it("fails closed before an auth version lookup is bound", async () => {
    vi.resetModules();
    const { sessionVersion } = await import("../server/session-version.ts"),
      data = { name: "Ren", role: "member" as const, userId: "u-ren", version: 1 };
    expect(sessionVersion.of(data)).toBe(1);
    expect(await sessionVersion.current(data)).toBe(Number.POSITIVE_INFINITY);
    expect(await sessionVersion.refresh()).toBeNull();
  });

  it("reads the current version through the bound lookup", async () => {
    vi.resetModules();
    const { bindAuthVersionLookup, sessionVersion } = await import("../server/session-version.ts"),
      data = { name: "Ren", role: "member" as const, userId: "u-ren", version: 1 };
    bindAuthVersionLookup(async (userId) => (userId === "u-ren" ? 2 : 3));
    expect(await sessionVersion.current(data)).toBe(2);
    expect(await sessionVersion.current({ ...data, userId: "u-other" })).toBe(3);
  });
});
