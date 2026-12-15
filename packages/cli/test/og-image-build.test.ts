import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { startServer } from "@kamski-js/frontend/node";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { workerEntrySource } from "../src/build/entry-sources.ts";
import { startDevServer } from "../src/dev/dev.ts";
import { builtFixture, copyFixture } from "./fixture-helpers.ts";

describe("og image build and server route", () => {
  it("embeds the og image renderer when fonts are declared", () => {
    const source = workerEntrySource({
      config: resolveConfig({ ogImage: { fonts: ["font.ttf"] } }),
      frameworkCloudflare: "/fw/cloudflare.ts",
      hasError: false,
      hasNotfound: false,
      ogImageFontsBase64: ["Zm9udA=="],
      pages: ["/"],
      staticHeaderRules: [{ detach: [], headers: [["x-a", "b"]], pattern: "/*" }],
    });
    expect(source).toContain("createOgImageRenderer, createWorker");
    expect(source).toContain('import ogWasm from "./og-resvg.wasm";');
    expect(source).toContain('["Zm9udA=="]');
    expect(source).toContain("ogImageRenderer: createOgImageRenderer");
  });

  it("writes static PNG files and renders server pages through the generated route", async () => {
    const app = await builtFixture("mini-og");
    const png = await readFile(join(app, "dist", "og.png"));
    expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain('content="https://mini.example/og.png"');
    const worker = await readFile(
      join(app, ".kamski", "internal", "cloudflare", "worker.ts"),
      "utf8",
    );
    expect(worker).toContain("createOgImageRenderer");
    expect(
      (await stat(join(app, ".kamski", "internal", "cloudflare", "og-resvg.wasm"))).size,
    ).toBeGreaterThan(1_000_000);
    const server = await startServer(app, { port: 0 });
    try {
      const live = await fetch(`http://127.0.0.1:${server.port}/live`);
      expect(await live.text()).toContain('content="https://mini.example/og/live.png"');
      const image = await fetch(`http://127.0.0.1:${server.port}/og/live.png`);
      expect(image.status).toBe(200);
      expect(image.headers.get("content-type")).toBe("image/png");
      const bytes = new Uint8Array(await image.arrayBuffer());
      expect(bytes.subarray(0, 8)).toEqual(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
      const missing = await fetch(`http://127.0.0.1:${server.port}/og/nope.png`);
      expect(missing.status).toBe(404);
    } finally {
      await server.shutdown();
    }
  });

  it("renders the generated route in the dev server", async () => {
    const server = await startDevServer(await copyFixture("mini-og"), { port: 0 });
    try {
      const image = await fetch(`http://127.0.0.1:${server.port}/og/live.png`);
      expect(image.status).toBe(200);
      expect(image.headers.get("content-type")).toBe("image/png");
      const home = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(await home.text()).toContain('content="https://mini.example/og.png"');
    } finally {
      await server.close();
    }
  });
});
