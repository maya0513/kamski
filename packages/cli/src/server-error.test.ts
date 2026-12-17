import { describe, expect, it } from "vite-plus/test";
import { startServer } from "@kamski-js/frontend/node";
import { builtFixture } from "./fixture.test-helpers.ts";

describe("runtime server error page", () => {
  it("answers with the custom 500 page when a route throws", async () => {
    const app = await builtFixture("mini-throw");
    const server = await startServer(app, { port: 0 });
    try {
      const response = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(response.status).toBe(500);
      expect(await response.text()).toContain("mini-throw custom 500");
    } finally {
      await server.close();
    }
  }, 60_000);
});
