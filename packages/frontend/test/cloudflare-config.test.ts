import { describe, expect, it } from "vite-plus/test";
import {
  cloudflareConfigSource,
  cloudflarePackageJsonSource,
  wranglerConfigSource,
} from "../src/build/entry-sources.ts";

describe("generated cf config sources", () => {
  it("generates the exact cloudflare config", () => {
    expect(cloudflareConfigSource({ name: "app" })).toBe(
      [
        "// kamski build が生成する cf 用設定。手で編集しない。",
        'import { bindings, defineConfig } from "cf/config";',
        "",
        "export default defineConfig({",
        "\tworker: {",
        '\t\tname: "app",',
        '\t\tcompatibilityDate: "2025-01-01",',
        '\t\tentrypoint: "worker.ts",',
        "\t\tassets: {",
        '\t\t\thtmlHandling: "none",',
        "\t\t\trunWorkerFirst: true,",
        "\t\t},",
        "\t\tenv: {",
        "\t\t\tASSETS: bindings.assets(),",
        "\t\t},",
        "\t},",
        "});",
        "",
      ].join("\n"),
    );
  });

  it("declares kv bindings only when configured", () => {
    const source = cloudflareConfigSource({ kvBindings: ["SESSIONS", "PAGE_CACHE"], name: "app" });
    expect(source).toContain("\t\t\tASSETS: bindings.assets(),");
    expect(source).toContain("\t\t\tSESSIONS: bindings.kv(),");
    expect(source).toContain("\t\t\tPAGE_CACHE: bindings.kv(),");
    expect(cloudflareConfigSource({ name: "app" })).not.toContain("bindings.kv()");
  });

  it("declares d1 bindings only when configured", () => {
    const source = cloudflareConfigSource({
      d1Bindings: ["DB"],
      kvBindings: ["SESSIONS"],
      name: "app",
    });
    expect(source).toContain("\t\t\tSESSIONS: bindings.kv(),");
    expect(source).toContain("\t\t\tDB: bindings.d1(),");
    expect(cloudflareConfigSource({ name: "app" })).not.toContain("bindings.d1()");
  });

  it("generates the exact wrangler config", () => {
    expect(wranglerConfigSource({ assetsDir: "../../dist" })).toBe(
      [
        "// kamski build が生成する wrangler 用設定。手で編集しない。",
        'import { defineWranglerConfig } from "wrangler/experimental-config";',
        "",
        "export default defineWranglerConfig({",
        '\tassetsDirectory: "../../dist",',
        "});",
        "",
      ].join("\n"),
    );
  });

  it("generates the exact cloudflare package.json", () => {
    expect(cloudflarePackageJsonSource({ name: "app" })).toBe(
      [
        "{",
        '  "name": "app",',
        '  "private": true,',
        '  "type": "module",',
        '  "devDependencies": {',
        '    "cf": "^1.1.0",',
        '    "wrangler": "^4.173.1"',
        "  }",
        "}",
        "",
      ].join("\n"),
    );
  });
});
