import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { startDevServer } from "../src/dev/dev.ts";

const here = import.meta.dirname;
const miniNested = join(here, "fixtures", "mini-nested");

async function copyFixture(src: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

async function until(check: () => boolean | Promise<boolean>, timeoutMs: number): Promise<boolean> {
  if (await check()) {
    return true;
  }
  if (timeoutMs <= 0) {
    return false;
  }
  await new Promise((resolvePromise) => {
    setTimeout(resolvePromise, 250);
  });
  return until(check, timeoutMs - 250);
}

describe("dev server broken inputs", () => {
  it("reports a non-error thrown while loading islands as the build error", async () => {
    const app = await copyFixture(miniNested);
    await writeFile(
      join(app, "islands", "Explode.ts"),
      'import { h } from "preact";\n' +
        'import { defineIsland } from "@kamski-js/frontend";\n' +
        'function Explode() { return h("span", null, "x"); }\n' +
        'export default defineIsland(Explode, { trigger: "load" });\n' +
        'throw "island boom";\n',
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("island boom");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("reports duplicate island names as the build error", async () => {
    const app = await copyFixture(miniNested);
    await mkdir(join(app, "islands", "sub"), { recursive: true });
    await writeFile(
      join(app, "islands", "sub", "Frame.tsx"),
      await readFile(join(app, "islands", "Frame.tsx"), "utf8"),
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(res.status).toBe(500);
      expect(await res.text()).toContain('duplicate island name "Frame"');
    } finally {
      await server.close();
    }
  }, 60_000);

  it("reports island files without a default export as the build error", async () => {
    const app = await copyFixture(miniNested);
    await writeFile(
      join(app, "islands", "format.ts"),
      "export function formatLabel(value: string): string {\n  return value.toUpperCase();\n}\n",
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(res.status).toBe(500);
      expect(await res.text()).toContain('island file "format.ts" has no default export');
    } finally {
      await server.close();
    }
  }, 60_000);

  it("answers 500 with a JSON internal_error when an endpoint handler throws", async () => {
    const app = await copyFixture(miniNested);
    await mkdir(join(app, "endpoints"), { recursive: true });
    await writeFile(
      join(app, "endpoints", "boom.ts"),
      'import { endpoint, v } from "@kamski-js/backend";\n' +
        "export default endpoint(\n" +
        '  { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/api/boom" },\n' +
        '  () => { throw new Error("endpoint boom"); },\n' +
        ");\n",
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/api/boom`);
      expect(res.status).toBe(500);
      await expect(res.json()).resolves.toEqual({ error: "internal_error" });
    } finally {
      await server.close();
    }
  }, 60_000);

  it("starts with a broken config as the build error and recovers when fixed", async () => {
    const app = await copyFixture(miniNested);
    const configFile = join(app, "kamski.config.ts");
    await writeFile(configFile, 'throw new Error("dev config boom");\n');
    const server = await startDevServer(app, { port: 0 });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      const res = await fetch(`${base}/`);
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("build failed");
      await writeFile(
        configFile,
        'import { defineConfig } from "../../../src/config.ts";\n\n' +
          'export default defineConfig({ title: "recovered" });\n',
      );
      const recovered = await until(async () => {
        const next = await fetch(`${base}/`);
        return next.status === 200 && (await next.text()).includes("<title>recovered</title>");
      }, 30_000);
      expect(recovered).toBe(true);
    } finally {
      await server.close();
    }
  }, 90_000);
});
