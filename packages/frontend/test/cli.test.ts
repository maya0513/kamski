import { cp, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { main } from "../src/cli.ts";

vi.mock("../src/server.ts", () => ({
  startServer: async () => {
    await Promise.resolve();
    return {
      close: async () => {
        await Promise.resolve();
      },
      port: 8080,
    };
  },
}));

vi.mock("../src/dev.ts", () => ({
  startDevServer: async () => {
    await Promise.resolve();
    return {
      close: async () => {
        await Promise.resolve();
      },
      port: 4321,
    };
  },
}));

const here = import.meta.dirname;
const miniPlain = join(here, "fixtures", "mini-plain"),
  mini = join(here, "fixtures", "mini"),
  miniFull = join(here, "fixtures", "mini-full");

async function copyFixture(src: string): Promise<string> {
  // Test/fixtures/<name> と同じ深さに置く：fixture の設定は相対パスで
  // フレームワークのソースを import するため、コピーもツリー内に要る。
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

describe("cli main", () => {
  it("prints usage with no args and with --help / -h", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main([])).toBe(0);
    expect(await main(["--help"])).toBe(0);
    expect(await main(["-h"])).toBe(0);
    expect(log).toHaveBeenCalledWith("usage: kamski <build|dev|start> [root] | kamski new <name>");
    log.mockRestore();
  });
  it("starts the dev server and prints its URL", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["dev", miniPlain])).toBe(0);
    expect(log).toHaveBeenCalledWith("dev server: http://localhost:4321/");
    log.mockRestore();
  });
  it("starts the runtime server and prints its URL", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["start", miniPlain])).toBe(0);
    expect(log).toHaveBeenCalledWith("server: http://localhost:8080/");
    log.mockRestore();
  });
  it("starts the runtime server for the current directory without a root", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["start"])).toBe(0);
    expect(log).toHaveBeenCalledWith("server: http://localhost:8080/");
    log.mockRestore();
  });
  it("starts the dev server for the current directory without a root", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["dev"])).toBe(0);
    expect(log).toHaveBeenCalledWith("dev server: http://localhost:4321/");
    log.mockRestore();
  });
  it("scaffolds a new project with kamski new", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {}),
      cwd = process.cwd(),
      parent = await mkdtemp(join(here, ".tmp-"));
    process.chdir(parent);
    try {
      expect(await main(["new", "my-app"])).toBe(0);
    } finally {
      process.chdir(cwd);
    }
    expect(log).toHaveBeenCalledWith("created my-app/package.json");
    expect(log).toHaveBeenCalledWith("done: cd my-app && pnpm install && pnpm dev");
    log.mockRestore();
  });
  it("rejects kamski new without a name", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await main(["new"])).toBe(1);
    expect(err).toHaveBeenCalledWith(
      "kamski new requires a project name\nusage: kamski <build|dev|start> [root] | kamski new <name>",
    );
    err.mockRestore();
  });
  it("rejects unknown commands", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await main(["frobnicate"])).toBe(1);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
  it("builds the current directory when no root is given", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {}),
      cwd = process.cwd();
    process.chdir(await copyFixture(miniPlain));
    try {
      expect(await main(["build"])).toBe(0);
    } finally {
      process.chdir(cwd);
    }
    log.mockRestore();
  }, 60_000);
  it("builds an app directory and reports skipped routes", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["build", await copyFixture(mini)])).toBe(0);
    expect(log).toHaveBeenCalledWith("skipped (prerender = false): /live");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("built"));
    log.mockRestore();
  }, 60_000);
  it("reports backend endpoints, notes and skipped routes for an integrated app", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["build", await copyFixture(miniFull)])).toBe(0);
    expect(log).toHaveBeenCalledWith("endpoint GET /api/health (health.ts)");
    expect(log).toHaveBeenCalledWith("endpoint GET /api/me (me.ts)");
    expect(log).toHaveBeenCalledWith("endpoint POST /api/echo (echo.ts)");
    expect(log).toHaveBeenCalledWith("skipped (prerender = false): /users/[id]");
    expect(log).toHaveBeenCalledWith(
      "load for /old returned a redirect to /; redirects cannot be represented in static output, so the page was skipped",
    );
    expect(log).toHaveBeenCalledWith(
      "cloudflare output was skipped: apps using endpoints or load are not supported on Cloudflare Workers yet (Node only)",
    );
    log.mockRestore();
  }, 60_000);
});
