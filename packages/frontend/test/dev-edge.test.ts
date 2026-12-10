import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { startDevServer, type DevServer } from "../src/dev/dev.ts";

const here = import.meta.dirname;
const miniNested = join(here, "fixtures", "mini-nested");

async function copyFixture(src: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

describe("dev server edge cases", () => {
  let server: DevServer;
  let base = "";
  beforeAll(async () => {
    const app = await copyFixture(miniNested);
    await writeFile(join(app, "public", "data.bin"), new Uint8Array([0, 1, 2]));
    await writeFile(
      join(app, "routes", "boom.tsx"),
      'export default function Boom() { throw new Error("boom"); }\n',
    );
    await writeFile(
      join(app, "routes", "boomstr.tsx"),
      'export default function BoomStr() { throw "boom string"; }\n',
    );
    server = await startDevServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("serves public files with unknown extensions as octet streams", async () => {
    const res = await fetch(`${base}/data.bin`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
  });

  it("answers 500 with the error message when a page throws", async () => {
    const res = await fetch(`${base}/boom`);
    expect(res.status).toBe(500);
    expect(await res.text()).toContain("boom");
  });

  it("answers 500 with the thrown value when a page throws a non-error", async () => {
    const res = await fetch(`${base}/boomstr`);
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("boom string");
  });
});

describe("dev server without config or a 404 page", () => {
  let server: DevServer;
  let base = "";
  beforeAll(async () => {
    const app = await copyFixture(miniNested);
    await rm(join(app, "kamski.config.ts"));
    await rm(join(app, "routes", "_404.tsx"));
    server = await startDevServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("renders with the default config", async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>kamski app</title>");
    expect(html).toContain("nested home");
  });

  it("answers a plain 404 for unknown paths", async () => {
    const res = await fetch(`${base}/nope`);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("not found");
  });
});

describe("dev server with an ssr 404 page", () => {
  let server: DevServer;
  let base = "";
  beforeAll(async () => {
    const app = await copyFixture(miniNested);
    await writeFile(
      join(app, "routes", "_404.tsx"),
      'export const mode = "ssr";\n' +
        "export default function NotFound() { return <h1>never rendered</h1>; }\n",
    );
    server = await startDevServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("reports the declaration as a build error instead of serving pages", async () => {
    const res = await fetch(`${base}/nope`);
    expect(res.status).toBe(500);
    expect(await res.text()).toContain('must not declare mode "ssr"');
  });
});

describe("dev server with a 404 page whose load reports notFound", () => {
  let server: DevServer;
  let base = "";
  beforeAll(async () => {
    const app = await copyFixture(miniNested);
    await writeFile(
      join(app, "routes", "_404.tsx"),
      'import { notFound } from "@kamski-js/frontend";\n' +
        'export const mode = "ssg";\n' +
        "export function load() { return notFound(); }\n" +
        "export default function NotFound() { return <h1>never rendered</h1>; }\n",
    );
    server = await startDevServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("falls back to the plain 404 when the 404 page does not render", async () => {
    const res = await fetch(`${base}/nope`);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("not found");
  });
});
