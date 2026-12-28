import { describe, expect, it } from "vite-plus/test";
import { lookupEnv, resolveSecret } from "./env.ts";

const DEV_SECRET = "development-secret-value-that-is-long-enough";

describe("process environment secrets", () => {
  it("requires secrets in production and uses the default without a process global", () => {
    const spec = { developmentDefault: DEV_SECRET, name: "SESSION_SECRET" },
      previousNodeEnv = process.env.NODE_ENV,
      previousSecret = process.env.SESSION_SECRET;
    process.env.NODE_ENV = "production";
    delete process.env.SESSION_SECRET;
    try {
      expect(lookupEnv("SESSION_SECRET", undefined)).toEqual({
        production: true,
        value: undefined,
      });
      expect(() => resolveSecret(spec, undefined)).toThrow(
        "SESSION_SECRET must be set in production",
      );
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = previousNodeEnv;
      }
      if (previousSecret === undefined) {
        delete process.env.SESSION_SECRET;
      } else {
        process.env.SESSION_SECRET = previousSecret;
      }
    }
    const holder = globalThis as { process?: unknown },
      original = holder.process;
    holder.process = undefined;
    try {
      expect(resolveSecret(spec, undefined)).toBe(DEV_SECRET);
    } finally {
      holder.process = original;
    }
    expect(() =>
      resolveSecret({ developmentDefault: "short", name: "SESSION_SECRET" }, undefined),
    ).toThrow("SESSION_SECRET must be at least 32 bytes");
  });
});
