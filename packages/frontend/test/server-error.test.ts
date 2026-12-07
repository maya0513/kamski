import { cp, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { startServer } from "../src/server/node.ts";

const here = import.meta.dirname;

describe("runtime server error page", () => {
  it("answers with the custom 500 page when a route throws", async () => {
    const dir = await mkdtemp(join(here, ".tmp-server-"));
    const app = join(dir, "app");
    await cp(join(here, "fixtures", "mini-throw"), app, { recursive: true });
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
