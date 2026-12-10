import { describe, expect, it, vi } from "vitest";
import {
  packageJsonOf,
  readCompatibilityDate,
  readKvBindings,
  renderWorkerdConfig,
  resolveWorkerdBin,
} from "../tools/workerd-smoke.ts";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("workerd smoke preparation", () => {
  it("resolves a package.json through an anchor package.json", () => {
    const found = packageJsonOf(join(appRoot, "package.json"), "wrangler");
    expect(found.endsWith(join("wrangler", "package.json"))).toBe(true);
  });

  it("throws for a package that cannot be resolved", () => {
    expect(() => packageJsonOf(join(appRoot, "package.json"), "no-such-package")).toThrow(
      "cannot resolve the no-such-package package",
    );
  });

  it("finds the workerd binary through wrangler", () => {
    const bin = resolveWorkerdBin(appRoot);
    expect(bin.endsWith(join("workerd", "bin", "workerd"))).toBe(true);
    expect(existsSync(bin)).toBe(true);
  });

  it("reads the compatibility date from the generated config", () => {
    expect(readCompatibilityDate('compatibilityDate: "2025-01-01",')).toBe("2025-01-01");
  });

  it("reads kv binding names from the generated config", () => {
    expect(
      readKvBindings("\t\t\tASSETS: bindings.assets(),\n\t\t\tSESSIONS: bindings.kv(),\n"),
    ).toEqual(["SESSIONS"]);
    expect(readKvBindings("\t\t\tASSETS: bindings.assets(),\n")).toEqual([]);
  });

  it("throws when the generated config has no compatibility date", () => {
    expect(() => readCompatibilityDate("worker: {}")).toThrow(
      "the generated cloudflare.config.ts has no compatibilityDate",
    );
  });

  it("renders a workerd config without nodejs_compat", () => {
    const config = renderWorkerdConfig(appRoot, "8799", "/tmp/smoke-work");
    expect(config).toContain('compatibilityDate = "2025-01-01"');
    expect(config).toContain('address = "127.0.0.1:8799"');
    expect(config).toContain(join(appRoot, "dist"));
    expect(config).toContain('( name = "SESSIONS", kvNamespace = "kv-sessions" )');
    expect(config).toContain('( name = "PAGE_CACHE", kvNamespace = "kv-page_cache" )');
    expect(config).toContain(join("/tmp/smoke-work", "kv-data"));
    expect(config).not.toContain("nodejs_compat");
  });

  it("renders a workerd config without kv services when no kv bindings are declared", () => {
    const root = mkdtempSync(join(tmpdir(), "kamski-workerd-smoke-"));
    mkdirSync(join(root, ".kamski", "cloudflare"), { recursive: true });
    writeFileSync(
      join(root, ".kamski", "cloudflare", "cloudflare.config.ts"),
      'compatibilityDate: "2025-01-01",\n\t\t\tASSETS: bindings.assets(),\n',
    );
    const config = renderWorkerdConfig(root, "8799", "/tmp/smoke-work");
    expect(config).toContain('( name = "ASSETS", service = "assets" )');
    expect(config).not.toContain("kvNamespace");
    expect(config).not.toContain("kv-disk");
  });

  it("prepares the bundle and config through the CLI entry", async () => {
    const workDir = mkdtempSync(join(tmpdir(), "kamski-workerd-smoke-"));
    const saved = process.argv;
    process.argv = [saved[0] as string, "run-workerd-smoke.ts", workDir, "8799"];
    vi.resetModules();
    try {
      await import("../tools/run-workerd-smoke.ts");
    } finally {
      process.argv = saved;
    }
    const bundle = readFileSync(join(workDir, "worker-bundle.mjs"), "utf8");
    expect(bundle.length).toBeGreaterThan(1000);
    const config = readFileSync(join(workDir, "config.capnp"), "utf8");
    expect(config).toContain('address = "127.0.0.1:8799"');
  }, 60_000);

  it("rejects a missing work directory argument", async () => {
    const saved = process.argv;
    process.argv = [saved[0] as string, "run-workerd-smoke.ts"];
    vi.resetModules();
    try {
      await expect(import("../tools/run-workerd-smoke.ts")).rejects.toThrow("usage:");
    } finally {
      process.argv = saved;
    }
  });

  it("rejects a missing port argument", async () => {
    const saved = process.argv;
    const workDir = mkdtempSync(join(tmpdir(), "kamski-workerd-smoke-"));
    process.argv = [saved[0] as string, "run-workerd-smoke.ts", workDir];
    vi.resetModules();
    try {
      await expect(import("../tools/run-workerd-smoke.ts")).rejects.toThrow("usage:");
    } finally {
      process.argv = saved;
    }
  });
});
