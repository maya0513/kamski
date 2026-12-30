import { describe, expect, it } from "vite-plus/test";
import { lookupEnv, resolveSecret } from "./env.ts";

const DEV_SECRET = "development-secret-value-that-is-long-enough";

describe("explicit environment resolution", () => {
  it("requires secrets in production and uses the default outside production", () => {
    const spec = { developmentDefault: DEV_SECRET, name: "SESSION_SECRET" };
    expect(lookupEnv("SESSION_SECRET", {}, { production: true })).toEqual({
      production: true,
      value: undefined,
    });
    expect(() => resolveSecret(spec, {}, { production: true })).toThrow(
      "SESSION_SECRET must be set in production",
    );
    expect(resolveSecret(spec, {}, { production: false })).toBe(DEV_SECRET);
    expect(resolveSecret(spec, undefined)).toBe(DEV_SECRET);
    expect(() =>
      resolveSecret({ developmentDefault: "short", name: "SESSION_SECRET" }, undefined),
    ).toThrow("SESSION_SECRET must be at least 32 bytes");
  });
});
