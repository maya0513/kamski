import { describe, expect, it } from "vite-plus/test";
import { startServer } from "@kamski-js/frontend/node";
import { builtFixture } from "./fixture.test-helpers.ts";

describe("page cache under a CSP nonce", () => {
  it("renders fresh and never stores a nonce-bearing response", async () => {
    const server = await startServer(await builtFixture("mini-cache-nonce"), { port: 0 });
    try {
      const base = `http://127.0.0.1:${server.port}`;
      const first = await fetch(`${base}/cached`);
      const firstPolicy = first.headers.get("content-security-policy") ?? "";
      expect(await first.text()).toContain("cached count 1");
      const second = await fetch(`${base}/cached`);
      const secondPolicy = second.headers.get("content-security-policy") ?? "";
      expect(await second.text()).toContain("cached count 2");
      expect(firstPolicy).toContain("'nonce-");
      expect(secondPolicy).toContain("'nonce-");
      expect(secondPolicy).not.toBe(firstPolicy);
    } finally {
      await server.close();
    }
  }, 60_000);
});
