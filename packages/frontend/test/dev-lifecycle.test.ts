import { cp, mkdtemp } from "node:fs/promises";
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

describe("dev server lifecycle", () => {
  it("listens on port 5173 by default", async () => {
    const server = await startDevServer(await copyFixture(miniNested));
    try {
      expect(server.port).toBe(5173);
    } finally {
      await server.close();
    }
  }, 60_000);

  it("rejects when the port is already in use", async () => {
    const first = await startDevServer(await copyFixture(miniNested), { port: 0 });
    try {
      const second = startDevServer(await copyFixture(miniNested), { port: first.port });
      const outcome = await Promise.race([
        second.then(
          () => "resolved",
          (error: unknown) => error,
        ),
        new Promise<string>((resolvePromise) => {
          setTimeout(() => {
            resolvePromise("pending");
          }, 10_000);
        }),
      ]);
      expect(outcome).toBeInstanceOf(Error);
      await second.catch(() => {});
    } finally {
      await first.close();
    }
  }, 60_000);

  it("restarts on the same app directory", async () => {
    const app = await copyFixture(miniNested);
    const first = await startDevServer(app, { port: 0 });
    await first.close();
    const second = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${second.port}/`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("nested home");
    } finally {
      await second.close();
    }
  }, 60_000);

  it("ends reload streams when the server closes", async () => {
    const server = await startDevServer(await copyFixture(miniNested), { port: 0 });
    const controller = new AbortController();
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/__kamski/reload`, {
        signal: controller.signal,
      });
      if (res.body === null) {
        throw new Error("reload response has no body");
      }
      const reader = res.body.getReader();
      const first = await reader.read();
      expect(new TextDecoder().decode(first.value)).toContain(": connected");
      await server.close();
      const ended = await Promise.race([
        reader.read().then((chunk) => chunk.done),
        new Promise<boolean>((resolvePromise) => {
          setTimeout(() => {
            resolvePromise(false);
          }, 5000);
        }),
      ]);
      expect(ended).toBe(true);
    } finally {
      controller.abort();
      await server.close().catch(() => {});
    }
  }, 60_000);
});
