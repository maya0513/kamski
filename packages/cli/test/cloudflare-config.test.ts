import { describe, expect, it } from "vite-plus/test";
import {
  cloudflareConfigSource,
  cloudflarePackageJsonSource,
  cloudflareWorkerDeclaration,
  wranglerConfigSource,
  wranglerJsoncSource,
  type CloudflareWorkerDeclaration,
} from "../src/build/entry-sources.ts";

describe("generated cf config sources", () => {
  it("builds the single worker declaration both config formats render from", () => {
    expect(cloudflareWorkerDeclaration({ name: "app" })).toEqual({
      assets: {
        binding: "ASSETS",
        directory: "assets",
        htmlHandling: "none",
        runWorkerFirst: true,
      },
      compatibilityDate: "2025-01-01",
      d1Bindings: [],
      entrypoint: "worker.ts",
      kvBindings: [],
      name: "app",
      crons: [],
      queueBindings: [],
      r2Bindings: [],
    });
    expect(
      cloudflareWorkerDeclaration({ d1Bindings: ["DB"], kvBindings: ["PAGE_CACHE"], name: "app" }),
    ).toMatchObject({ d1Bindings: ["DB"], kvBindings: ["PAGE_CACHE"] });
  });

  it("generates the exact cloudflare config", () => {
    expect(cloudflareConfigSource(cloudflareWorkerDeclaration({ name: "app" }))).toBe(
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
    const source = cloudflareConfigSource(
      cloudflareWorkerDeclaration({ kvBindings: ["CACHE", "PAGE_CACHE"], name: "app" }),
    );
    expect(source).toContain("\t\t\tASSETS: bindings.assets(),");
    expect(source).toContain("\t\t\tCACHE: bindings.kv(),");
    expect(source).toContain("\t\t\tPAGE_CACHE: bindings.kv(),");
    expect(cloudflareConfigSource(cloudflareWorkerDeclaration({ name: "app" }))).not.toContain(
      "bindings.kv()",
    );
  });

  it("declares d1 bindings only when configured", () => {
    const source = cloudflareConfigSource(
      cloudflareWorkerDeclaration({ d1Bindings: ["DB"], kvBindings: ["PAGE_CACHE"], name: "app" }),
    );
    expect(source).toContain("\t\t\tPAGE_CACHE: bindings.kv(),");
    expect(source).toContain("\t\t\tDB: bindings.d1(),");
    expect(cloudflareConfigSource(cloudflareWorkerDeclaration({ name: "app" }))).not.toContain(
      "bindings.d1()",
    );
  });

  it("declares r2 bindings in both config formats only when configured", () => {
    const declaration = cloudflareWorkerDeclaration({ name: "app", r2Bindings: ["PHOTOS"] });
    expect(cloudflareConfigSource(declaration)).toContain("\t\t\tPHOTOS: bindings.r2(),");
    const parsed: unknown = JSON.parse(
      wranglerJsoncSource(declaration).slice(wranglerJsoncSource(declaration).indexOf("{")),
    );
    expect(parsed).toMatchObject({
      r2_buckets: [{ binding: "PHOTOS", bucket_name: "app-photos" }],
    });
    expect(cloudflareConfigSource(cloudflareWorkerDeclaration({ name: "app" }))).not.toContain(
      "bindings.r2()",
    );
  });

  it("declares queue bindings and cron triggers in both config formats", () => {
    const declaration = cloudflareWorkerDeclaration({
      crons: ["0 * * * *"],
      name: "app",
      queueBindings: ["JOBS"],
    });
    const source = cloudflareConfigSource(declaration);
    expect(source).toContain('import { bindings, defineConfig, triggers } from "cf/config";');
    expect(source).toContain('\t\t\tJOBS: bindings.queue({ name: "app-jobs" }),');
    expect(source).toContain('\t\t\ttriggers.scheduled({ schedule: "0 * * * *" }),');
    expect(source).toContain('\t\t\ttriggers.queue({ name: "app-jobs" }),');
    const parsed: unknown = JSON.parse(
      wranglerJsoncSource(declaration).slice(wranglerJsoncSource(declaration).indexOf("{")),
    );
    expect(parsed).toMatchObject({
      queues: {
        consumers: [{ queue: "app-jobs" }],
        producers: [{ binding: "JOBS", queue: "app-jobs" }],
      },
      triggers: { crons: ["0 * * * *"] },
    });
  });

  it("generates the exact wrangler config", () => {
    expect(wranglerConfigSource(cloudflareWorkerDeclaration({ name: "app" }))).toBe(
      [
        "// kamski build が生成する wrangler 用設定。手で編集しない。",
        'import { defineWranglerConfig } from "wrangler/experimental-config";',
        "",
        "export default defineWranglerConfig({",
        '\tassetsDirectory: "assets",',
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

describe("generated wrangler.jsonc", () => {
  it("generates the exact wrangler.jsonc without bindings", () => {
    const source = wranglerJsoncSource(cloudflareWorkerDeclaration({ name: "app" }));
    expect(source).toBe(
      [
        "// kamski build が生成する wrangler 設定。手で編集しない。",
        "{",
        '  "name": "app",',
        '  "main": "worker.ts",',
        '  "compatibility_date": "2025-01-01",',
        '  "assets": {',
        '    "directory": "assets",',
        '    "binding": "ASSETS",',
        '    "html_handling": "none",',
        '    "run_worker_first": true',
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    expect(source).not.toContain("compatibility_flags");
    expect(source).not.toContain("nodejs_compat");
    expect(source).not.toContain("kv_namespaces");
    expect(source).not.toContain("d1_databases");
  });

  it("declares kv and d1 bindings from the same declaration", () => {
    const source = wranglerJsoncSource(
      cloudflareWorkerDeclaration({
        d1Bindings: ["DB", "PAGE_CACHE_DB"],
        kvBindings: ["CACHE", "PAGE_CACHE"],
        name: "shop",
      }),
    );
    const parsed: unknown = JSON.parse(source.slice(source.indexOf("{")));
    expect(parsed).toEqual({
      name: "shop",
      main: "worker.ts",
      compatibility_date: "2025-01-01",
      assets: {
        directory: "assets",
        binding: "ASSETS",
        html_handling: "none",
        run_worker_first: true,
      },
      kv_namespaces: [
        { binding: "CACHE", id: "shop-cache" },
        { binding: "PAGE_CACHE", id: "shop-page-cache" },
      ],
      d1_databases: [
        { binding: "DB", database_name: "shop-db" },
        { binding: "PAGE_CACHE_DB", database_name: "shop-page-cache-db" },
      ],
    });
  });

  it("renders route-list run_worker_first and other html handling values", () => {
    const declaration = cloudflareWorkerDeclaration({ name: "app" });
    declaration.assets.htmlHandling = "auto-trailing-slash";
    declaration.assets.runWorkerFirst = ["/*", "!/assets/*"];
    const source = wranglerJsoncSource(declaration);
    expect(source).toContain('"html_handling": "auto-trailing-slash"');
    expect(source).toContain('"run_worker_first": [');
    expect(cloudflareConfigSource(declaration)).toContain('runWorkerFirst: ["/*","!/assets/*"],');
  });

  it("rejects declaration parts wrangler.jsonc cannot represent", () => {
    const base = cloudflareWorkerDeclaration({ name: "app" });
    const cases: { declaration: CloudflareWorkerDeclaration; fragment: string }[] = [
      { declaration: { ...base, name: "My App" }, fragment: "worker name" },
      { declaration: { ...base, name: "a".repeat(64) }, fragment: "worker name" },
      { declaration: { ...base, compatibilityDate: "2025/01/01" }, fragment: "compatibility date" },
      { declaration: { ...base, entrypoint: "/worker.ts" }, fragment: "entrypoint" },
      { declaration: { ...base, entrypoint: "../worker.ts" }, fragment: "entrypoint" },
      { declaration: { ...base, entrypoint: "" }, fragment: "entrypoint" },
      {
        declaration: { ...base, assets: { ...base.assets, directory: "../../dist" } },
        fragment: "assets directory",
      },
      {
        declaration: { ...base, assets: { ...base.assets, htmlHandling: "sometimes" } },
        fragment: "html handling",
      },
      { declaration: { ...base, kvBindings: ["has-dash"] }, fragment: "binding names" },
      { declaration: { ...base, kvBindings: ["ASSETS"] }, fragment: "duplicate" },
      {
        declaration: { ...base, d1Bindings: ["DB"], kvBindings: ["DB"] },
        fragment: "duplicate",
      },
    ];
    for (const { declaration, fragment } of cases) {
      expect(() => wranglerJsoncSource(declaration)).toThrow(
        `kamski build: wrangler.jsonc cannot represent the Cloudflare worker declaration:`,
      );
      expect(() => wranglerJsoncSource(declaration)).toThrow(fragment);
    }
  });
});
