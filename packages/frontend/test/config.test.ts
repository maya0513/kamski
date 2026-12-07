import { describe, expect, it } from "vite-plus/test";
import { defineConfig, resolveConfig } from "../src/config.ts";

describe("resolveConfig", () => {
  it("returns the defaults", () => {
    expect(resolveConfig()).toEqual({
      endpointsDir: "endpoints",
      islandsDir: "islands",
      lang: "en",
      outDir: "dist",
      publicDir: "public",
      routesDir: "routes",
      serverFile: "kamski.server.ts",
      title: "kamski app",
    });
  });
  it("merges partial config", () => {
    const config = resolveConfig({ lang: "ja", title: "私のサイト" });
    expect(config.lang).toBe("ja");
    expect(config.title).toBe("私のサイト");
    expect(config.routesDir).toBe("routes");
  });
  it("keeps client navigation off unless explicitly enabled", () => {
    expect(resolveConfig().clientNavigation).toBeUndefined();
    expect(resolveConfig({ clientNavigation: true }).clientNavigation).toBe(true);
    expect(resolveConfig({ clientNavigation: false }).clientNavigation).toBe(false);
  });
  it("keeps openapi generation off unless configured and validates its fields", () => {
    expect(resolveConfig().openapi).toBeUndefined();
    expect(resolveConfig({ openapi: { title: "API", version: "1" } }).openapi).toEqual({
      title: "API",
      version: "1",
    });
    expect(
      resolveConfig({ openapi: { file: "spec.json", title: "API", version: "1" } }).openapi?.file,
    ).toBe("spec.json");
    expect(() => resolveConfig({ openapi: { title: "", version: "1" } })).toThrow(
      "openapi.title must not be empty",
    );
    expect(() => resolveConfig({ openapi: { title: "API", version: "" } })).toThrow(
      "openapi.version must not be empty",
    );
    expect(() => resolveConfig({ openapi: { file: "", title: "API", version: "1" } })).toThrow(
      "openapi.file must be a relative path",
    );
    expect(() => resolveConfig({ openapi: { file: "/abs.json", title: "API", version: "1" } })).toThrow(
      "openapi.file must be a relative path",
    );
  });
  it("rejects empty directory settings", () => {
    expect(() => resolveConfig({ routesDir: "" })).toThrow("must not be empty");
    expect(() => resolveConfig({ publicDir: "" })).toThrow("publicDir must not be empty");
  });
  it("rejects absolute directory settings", () => {
    expect(() => resolveConfig({ outDir: "/tmp/out" })).toThrow("must be a relative path");
  });
  it("validates the backend settings like the other paths", () => {
    expect(resolveConfig({ endpointsDir: "api-endpoints" }).endpointsDir).toBe("api-endpoints");
    expect(resolveConfig({ serverFile: "server.ts" }).serverFile).toBe("server.ts");
    expect(() => resolveConfig({ endpointsDir: "" })).toThrow("endpointsDir must not be empty");
    expect(() => resolveConfig({ endpointsDir: "/abs" })).toThrow(
      "endpointsDir must be a relative path",
    );
    expect(() => resolveConfig({ serverFile: "" })).toThrow("serverFile must not be empty");
    expect(() => resolveConfig({ serverFile: "/abs/server.ts" })).toThrow(
      "serverFile must be a relative path",
    );
  });
});

describe("defineConfig", () => {
  it("is the identity helper used in kamski.config.ts", () => {
    expect(defineConfig({ title: "x" }).title).toBe("x");
    expect(defineConfig().title).toBe("kamski app");
  });
});
