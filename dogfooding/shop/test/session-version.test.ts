import { describe, expect, it } from "vitest";
import { sessionVersion, type SessionVersionCtx } from "../server/session-version.ts";

const data = { name: "Ren", role: "member" as const, userId: "u-ren", version: 1 };

function ctxWith(authVersion: number | undefined): SessionVersionCtx {
  return {
    db: {
      credentialFor: async () => (authVersion === undefined ? undefined : { authVersion }),
    },
    users: [{ id: "u-ren" }],
  };
}

describe("session version from ctx", () => {
  it("reads the current version from the ctx credential", async () => {
    expect(sessionVersion.of(data)).toBe(1);
    expect(await sessionVersion.current(data, ctxWith(2))).toBe(2);
    expect(sessionVersion.refresh).toBeUndefined();
  });

  it("falls back to the initial version without a credential", async () => {
    expect(await sessionVersion.current(data, ctxWith(undefined))).toBe(1);
  });

  it("fails closed for a user absent from the ctx", async () => {
    const ctx = ctxWith(2);
    expect(await sessionVersion.current({ ...data, userId: "u-other" }, ctx)).toBe(
      Number.POSITIVE_INFINITY,
    );
  });

  it("keeps two ctx instances independent", async () => {
    expect(await sessionVersion.current(data, ctxWith(2))).toBe(2);
    expect(await sessionVersion.current(data, ctxWith(5))).toBe(5);
    expect(await sessionVersion.current(data, ctxWith(2))).toBe(2);
  });
});
