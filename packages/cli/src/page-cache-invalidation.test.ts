import { describe, expect, it } from "vite-plus/test";
import { startServer } from "@kamski-js/frontend/node";
import { builtFixture } from "./fixture.test-helpers.ts";

describe("declared cache invalidation binding", () => {
  it("rejects a static invalidation template no page cache declares at build time", async () => {
    await expect(builtFixture("mini-cache-unknown-tag")).rejects.toThrow(
      "endpoint POST /api/invalidate-missing invalidates the cache tag missing but no page cache declares it",
    );
  }, 60_000);

  it("rejects declared invalidation in a backend-only app at build time", async () => {
    await expect(builtFixture("mini-backend-invalidate")).rejects.toThrow(
      "endpoint POST /api/invalidate-numbers declares cache invalidation but this app has no pages",
    );
  }, 60_000);

  it("invalidates through the declared page cache store and surfaces its failure", async () => {
    const server = await startServer(await builtFixture("mini-cache-invalidate-store"), {
      port: 0,
    });
    try {
      const base = `http://127.0.0.1:${server.port}`;
      expect(await (await fetch(`${base}/cached`)).text()).toContain("cached count 1");
      const response = await fetch(`${base}/api/invalidate-numbers`, { method: "POST" });
      expect(response.status).toBe(500);
    } finally {
      await server.close();
    }
  }, 60_000);
});
