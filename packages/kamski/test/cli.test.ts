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
  miniApi = join(here, "fixtures", "mini-api");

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
    expect(log).toHaveBeenCalledWith("usage: kamski <build|dev|start> [root]");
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
  it("reports api endpoints, notes and skipped api routes", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["build", await copyFixture(miniApi)])).toBe(0);
    expect(log).toHaveBeenCalledWith("api /api/hello (application/json)");
    expect(log).toHaveBeenCalledWith("api /api/raw (no content type)");
    expect(log).toHaveBeenCalledWith(
      "api /api/submit: no GET export; nothing was built (exported methods: POST)",
    );
    expect(log).toHaveBeenCalledWith("skipped (prerender = false): /api/off");
    log.mockRestore();
  }, 60_000);
});
