import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { startServer } from "../src/server/node.ts";

const here = import.meta.dirname;
const miniStream = join(here, "fixtures", "mini-stream");

async function copyFixture(src: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

async function appendServerExport(app: string, line: string): Promise<void> {
  const file = join(app, "kamski.server.ts");
  const current = await readFile(file, "utf8");
  await writeFile(file, `${current}\n${line}\n`);
}

describe("streaming pages with a server file cspNonce", () => {
  it("puts the nonce on the swap and patch scripts of a streamed page", async () => {
    const app = await copyFixture(miniStream);
    await appendServerExport(app, 'export function cspNonce(): string { return "test-nonce"; }');
    const server = await startServer(app, { port: 0 });
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/live`);
      expect(response.status).toBe(200);
      const body = await response.text();
      expect(body).toContain('<script nonce="test-nonce">globalThis.__kamskiAsync=');
      expect(body).not.toContain("<script>globalThis.__kamskiAsync=");
      expect(body).toContain('<script nonce="test-nonce">globalThis.__kamskiAsync(0)</script>');
      expect(body).toContain("slow content");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("rejects a server file whose cspNonce is not a function", async () => {
    const app = await copyFixture(miniStream);
    await appendServerExport(app, 'export const cspNonce = "not-a-function";');
    await expect(startServer(app, { port: 0 })).rejects.toThrow(
      "kamski server file cspNonce must be a function",
    );
  }, 60_000);
});
