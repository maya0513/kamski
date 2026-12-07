import { cp, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "../src/build/build.ts";

const here = import.meta.dirname;
const mini = join(here, "fixtures", "mini");
const miniPlain = join(here, "fixtures", "mini-plain");

async function copyFixture(src: string): Promise<string> {
  // Test/fixtures/<name> と同じ深さに置く：fixture の設定は相対パスで
  // フレームワークのソースを import するため、コピーもツリー内に要る。
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

describe("buildApp jsx configuration", () => {
  it("builds an app whose tsconfig does not configure jsx", async () => {
    const app = await copyFixture(mini);
    await writeFile(join(app, "tsconfig.json"), '{ "compilerOptions": { "noEmit": true } }\n');
    const result = await buildApp(app);
    expect(result.written).toContain(join("dist", "index.html"));
  }, 60_000);
});

describe("buildApp client assets", () => {
  it("emits island modules with a default export and one shared preact chunk", async () => {
    const app = await copyFixture(mini);
    await buildApp(app);

    // Island モジュールは loader が import できる形（default export が
    // コンポーネント）でなければならない。アプリ形式のビルドは entry の
    // Export を落とすため、lib 形式で作られていることの回帰テスト。
    const islandPath = join(app, "dist", "assets", "islands", "Counter.js");
    const islandModule = (await import(pathToFileURL(islandPath).href)) as {
      default?: unknown;
    };
    expect(typeof islandModule.default).toBe("function");

    // Loader と island は preact の実体を共有しなければならない
    // （分かれると @preact/signals のフックが描画側に繋がらない）。
    const assetFiles = await readdir(join(app, "dist", "assets"));
    const sharedChunk = assetFiles.find(
      (file) => file.startsWith("shared-") && file.endsWith(".js"),
    );
    if (sharedChunk === undefined) {
      throw new Error("shared chunk was not emitted");
    }
    const clientJs = await readFile(join(app, "dist", "assets", "client.js"), "utf8");
    const islandJs = await readFile(islandPath, "utf8");
    expect(clientJs).toContain(sharedChunk);
    expect(islandJs).toContain(sharedChunk);
  }, 60_000);

  it("keeps @preact/signals external in the server bundle", async () => {
    const app = await copyFixture(miniPlain);
    await buildApp(app);
    const serverDir = join(app, ".kamski", "server");
    const files = (await readdir(serverDir)).filter((file) => file.endsWith(".js"));
    const parts = await Promise.all(
      files.map(async (file) => {
        const content = await readFile(join(serverDir, file), "utf8");
        return content;
      }),
    );
    const bundle = parts.join("\n");
    // サーババンドルでは @preact/signals を外部として扱う。
    // バンドルへ取り込むと Node 側の実体と二重に preact の options を
    // 書き換え、SSR が Cycle detected で落ちる（island のないアプリ）。
    expect(bundle).toContain('from "@preact/signals"');
    expect(bundle).not.toContain("ReactiveTextNode");
  }, 60_000);
});
