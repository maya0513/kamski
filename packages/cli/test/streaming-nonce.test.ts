import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { startServer } from "@kamski-js/frontend/node";
import { copyFixture } from "./fixture-helpers.ts";
import { buildApp } from "../src/build/build.ts";

async function appendServerExport(app: string, line: string): Promise<void> {
  const file = join(app, "kamski.server.ts");
  const current = await readFile(file, "utf8");
  await writeFile(file, `${current}\n${line}\n`);
}

describe("streaming pages under the framework CSP nonce", () => {
  it("stamps one fresh nonce on the swap, patch, and tail scripts and the header", async () => {
    const app = await copyFixture("mini-stream");
    await buildApp(app);
    const server = await startServer(app, { port: 0 });
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/live`);
      expect(response.status).toBe(200);
      const policy = response.headers.get("content-security-policy") ?? "",
        nonce = /'nonce-(?<nonce>[^']+)'/u.exec(policy)?.groups?.nonce;
      expect(nonce).toMatch(/^[A-Za-z0-9_-]{22}$/u);
      expect(policy).toContain(`script-src 'self' 'nonce-${nonce}'`);
      const body = await response.text();
      expect(body).toContain(`<script nonce="${nonce}">globalThis.__kamskiAsync=`);
      expect(body).not.toContain("<script>globalThis.__kamskiAsync=");
      expect(body).toContain(`<script nonce="${nonce}">globalThis.__kamskiAsync(0)</script>`);
      expect(body).toContain("slow content");
      const second = await fetch(`http://127.0.0.1:${server.port}/live`);
      expect(second.headers.get("content-security-policy")).not.toBe(policy);
      await second.text();
    } finally {
      await server.close();
    }
  }, 60_000);

  it("rejects a server file that still exports cspNonce", async () => {
    const app = await copyFixture("mini-stream");
    await appendServerExport(app, 'export function cspNonce(): string { return "test-nonce"; }');
    await expect(buildApp(app)).rejects.toThrow("kamski server file cspNonce is no longer used");
  }, 60_000);
});
