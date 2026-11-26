import { describe, expect, it } from "vite-plus/test";
import { defineConfig, resolveConfig } from "../src/config.ts";

describe("resolveConfig", () => {
  it("returns the defaults", () => {
    expect(resolveConfig()).toEqual({
      islandsDir: "islands",
      lang: "en",
      outDir: "dist",
      publicDir: "public",
      routesDir: "routes",
      title: "kamski app",
    });
  });
  it("merges partial config", () => {
    const config = resolveConfig({ lang: "ja", title: "私のサイト" });
    expect(config.lang).toBe("ja");
    expect(config.title).toBe("私のサイト");
    expect(config.routesDir).toBe("routes");
  });
  it("rejects empty directory settings", () => {
    expect(() => resolveConfig({ routesDir: "" })).toThrow("must not be empty");
    expect(() => resolveConfig({ publicDir: "" })).toThrow("publicDir must not be empty");
  });
  it("rejects absolute directory settings", () => {
    expect(() => resolveConfig({ outDir: "/tmp/out" })).toThrow("must be a relative path");
  });
});

describe("defineConfig", () => {
  it("is the identity helper used in kamski.config.ts", () => {
    expect(defineConfig({ title: "x" }).title).toBe("x");
    expect(defineConfig().title).toBe("kamski app");
  });
});
