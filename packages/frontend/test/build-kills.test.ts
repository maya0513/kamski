import { cp, mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { buildApp } from "../src/build/build.ts";

const here = import.meta.dirname;

async function copyFixture(name: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(join(here, "fixtures", name), app, { recursive: true });
  return app;
}

describe("buildApp feeds, navigation, and error flags", () => {
  it("builds the feed and ignores stray non-TypeScript files in the feeds directory", async () => {
    const app = await copyFixture("mini-feeds-stray");
    await buildApp(app);
    const xml = await readFile(join(app, "dist", "blog.xml"), "utf8");
    expect(xml).toContain("stray blog");
    expect(xml).toContain("first post");
  }, 60_000);

  it("emits the navigation loader in the page and the client entry when enabled", async () => {
    const app = await copyFixture("mini-nav");
    await buildApp(app);
    const html = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(html).toContain('<script type="module" src="/assets/client.js"></script>');
    const entry = await readFile(join(app, ".kamski", "entry-client.tsx"), "utf8");
    expect(entry).toContain("installClientNavigation");
    const clientJs = await readFile(join(app, "dist", "assets", "client.js"), "utf8");
    expect(clientJs.trim().includes("\n")).toBe(false);
  }, 60_000);

  it("records the error page presence in the cloudflare worker flags", async () => {
    const withError = await copyFixture("mini-throw");
    await buildApp(withError);
    const workerWith = await readFile(
      join(withError, ".kamski", "cloudflare", "worker.ts"),
      "utf8",
    );
    expect(workerWith).toContain("hasError: true");
    const withoutError = await copyFixture("mini-nav");
    await buildApp(withoutError);
    const workerWithout = await readFile(
      join(withoutError, ".kamski", "cloudflare", "worker.ts"),
      "utf8",
    );
    expect(workerWithout).toContain("hasError: false");
  }, 60_000);
});

describe("buildApp island bundle side effects", () => {
  it("keeps side-effect-only modules imported by an island", async () => {
    const app = await copyFixture("mini-sidefx");
    await buildApp(app);
    const bundle = await readFile(join(app, "dist", "assets", "islands", "Counter.js"), "utf8");
    expect(bundle).toContain("sidefx-marker-xyz");
  }, 60_000);
});
