import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { main } from "./cli/cli.ts";
import { copyFixture, here } from "./fixture.test-helpers.ts";

const serverCalls = vi.hoisted(() => ({
  dev: [] as unknown[][],
  start: [] as unknown[][],
}));

vi.mock("@kamski-js/frontend/node", () => ({
  startServer: async (...args: unknown[]) => {
    serverCalls.start.push(args);
    await Promise.resolve();
    if (String(args[0]).includes("boom")) {
      throw new Error(
        String(args[0]).includes("config-boom")
          ? "kamski config: title must be a non-empty string"
          : "port already in use",
      );
    }
    return {
      close: async () => {
        await Promise.resolve();
      },
      port: 8080,
    };
  },
}));

vi.mock("./dev/dev.ts", () => ({
  startDevServer: async (...args: unknown[]) => {
    serverCalls.dev.push(args);
    await Promise.resolve();
    if (String(args[0]).includes("string-boom")) {
      const failure: unknown = "dev exploded";
      throw failure;
    }
    return {
      close: async () => {
        await Promise.resolve();
      },
      port: 4321,
    };
  },
}));

vi.mock("./build/check-client.ts", () => ({
  checkAppClient: async (root: string) => {
    await Promise.resolve();
    return root.includes("stale")
      ? { fresh: false, message: "generated client is stale" }
      : { fresh: true, message: "generated client is fresh" };
  },
}));

const miniPlain = join(here, "fixtures", "mini-plain");

describe("cli main", () => {
  it("prints usage with no args and with --help / -h", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main([])).toBe(0);
    expect(await main(["--help"])).toBe(0);
    expect(await main(["-h"])).toBe(0);
    expect(log).toHaveBeenCalledWith(
      "usage: kamski build [root] [--verbose | --json] | kamski <dev|start> [root] [--port <port>] | kamski check [root] | kamski analyze [root] [--json] [--budget <gzip-bytes>] | kamski new <name>",
    );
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
    expect(err).toHaveBeenCalledWith(expect.stringContaining("kamski: new requires"));
    err.mockRestore();
  });
  it("prints usage for --help in any position", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["build", "--help"])).toBe(0);
    expect(await main(["new", "-h"])).toBe(0);
    expect(await main(["dev", "some-root", "--help"])).toBe(0);
    expect(log).toHaveBeenCalledTimes(3);
    log.mockRestore();
  });
  it("passes --port through to dev and start", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    serverCalls.dev.length = 0;
    serverCalls.start.length = 0;
    expect(await main(["dev", miniPlain, "--port", "3000"])).toBe(0);
    expect(await main(["start", "--port=4000", miniPlain])).toBe(0);
    expect(await main(["dev", "--port", "0"])).toBe(0);
    expect(serverCalls.dev[0]?.[1]).toEqual({ port: 3000 });
    expect(serverCalls.start[0]?.[1]).toEqual({ port: 4000 });
    expect(serverCalls.dev[1]?.[1]).toEqual({ port: 0 });
    log.mockRestore();
  });
  it("rejects extra arguments, unknown options, and invalid ports", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await main(["build", miniPlain, "extra"])).toBe(1);
    expect(err).toHaveBeenCalledWith(
      expect.stringContaining('kamski: unexpected argument "extra" for kamski build'),
    );
    expect(await main(["new", "a", "b"])).toBe(1);
    expect(await main(["build", "--port", "3000"])).toBe(1);
    expect(err).toHaveBeenCalledWith(
      expect.stringContaining(
        'kamski: unknown option "--port" for kamski build: known options are --verbose and --json',
      ),
    );
    expect(await main(["dev", "--wat"])).toBe(1);
    expect(await main(["check", "--wat"])).toBe(1);
    expect(err).toHaveBeenCalledWith(
      expect.stringContaining(
        'kamski: unknown option "--wat" for kamski check: kamski check takes no options',
      ),
    );
    expect(await main(["dev", "--port"])).toBe(1);
    expect(err).toHaveBeenCalledWith(expect.stringContaining("kamski: --port requires a value"));
    expect(await main(["dev", "--port", "abc"])).toBe(1);
    expect(await main(["start", "--port=-1"])).toBe(1);
    expect(await main(["start", "--port", "65536"])).toBe(1);
    expect(await main(["dev", "--port", "3000", "--port", "3001"])).toBe(1);
    expect(err).toHaveBeenCalledWith(
      expect.stringContaining('duplicate option "--port": pass --port once'),
    );
    err.mockRestore();
  });
  it("reports failures as kamski: <message> with exit code 1", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await main(["new", "../evil"])).toBe(1);
    expect(err).toHaveBeenCalledWith(expect.stringContaining("kamski: invalid project name"));
    expect(await main(["start", join(here, "boom")])).toBe(1);
    expect(err).toHaveBeenCalledWith("kamski: port already in use");
    expect(await main(["start", join(here, "config-boom")])).toBe(1);
    expect(err).toHaveBeenCalledWith("kamski config: title must be a non-empty string");
    expect(await main(["dev", join(here, "string-boom")])).toBe(1);
    expect(err).toHaveBeenCalledWith("kamski: dev exploded");
    err.mockRestore();
  });
  it("rejects unknown commands", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await main(["frobnicate"])).toBe(1);
    expect(err).toHaveBeenCalledWith(expect.stringContaining("unknown command"));
    err.mockRestore();
  });
});

describe("cli build", () => {
  it("builds the current directory when no root is given", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {}),
      cwd = process.cwd();
    process.chdir(await copyFixture("mini-plain"));
    try {
      expect(await main(["build"])).toBe(0);
    } finally {
      process.chdir(cwd);
    }
    log.mockRestore();
  }, 60_000);
  it("builds an app directory and summarizes pages, bundles, skipped routes and notes", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["build", await copyFixture("mini")])).toBe(0);
    const lines = log.mock.calls.map((call) => String(call[0]));
    expect(lines[0]).toMatch(
      /^build: \d+ page\(s\), \d+ file\(s\) written \(\d+ bytes\), 0 endpoint\(s\), 1 skipped route\(s\)$/u,
    );
    expect(lines.some((line) => line.startsWith("bundle client: "))).toBe(true);
    expect(lines.some((line) => line.startsWith("bundle server: 1 file(s), "))).toBe(true);
    expect(lines.some((line) => line.startsWith("notes: "))).toBe(true);
    expect(lines.some((line) => line.startsWith("built "))).toBe(false);
    expect(lines).not.toContain("skipped (rendered at request time): /live");
    log.mockRestore();
  }, 60_000);
  it("enumerates files, endpoints, skipped routes and notes with --verbose", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["build", await copyFixture("mini-full"), "--verbose"])).toBe(0);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("3 endpoint(s), 3 skipped route(s)"));
    expect(log).toHaveBeenCalledWith(expect.stringContaining("built "));
    expect(log).toHaveBeenCalledWith("endpoint GET /api/health (health.ts) transport=fetch");
    expect(log).toHaveBeenCalledWith("endpoint GET /api/me (me.ts) transport=fetch");
    expect(log).toHaveBeenCalledWith("endpoint POST /api/echo (echo.ts) transport=fetch");
    expect(log).toHaveBeenCalledWith("skipped (rendered at request time): /users/[id]");
    expect(log).toHaveBeenCalledWith(
      "note [skipped-page] load for /old returned a redirect; redirects cannot be represented in static output, so the page was skipped",
    );
    log.mockRestore();
  }, 60_000);
  it("prints only the machine-readable report with --json", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["build", "--json", await copyFixture("mini-full")])).toBe(0);
    expect(log).toHaveBeenCalledTimes(1);
    const report = JSON.parse(String(log.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(Object.keys(report).toSorted()).toEqual([
      "bundles",
      "endpoints",
      "feedPaths",
      "notes",
      "pages",
      "pluginPaths",
      "skipped",
      "version",
      "written",
      "writtenBytes",
    ]);
    expect(report.version).toBe(1);
    expect(report.skipped).toContain("/users/[id]");
    expect(report.endpoints).toContainEqual(
      expect.objectContaining({ file: "health.ts", method: "GET", path: "/api/health" }),
    );
    const bundles = report.bundles as Record<string, { bytes: number } | null>;
    expect(bundles.client).toEqual({ bytes: 0, files: 0, gzipBytes: 0 });
    expect(bundles.server?.bytes).toBeGreaterThan(0);
    const notes = report.notes as { byKind: { kind: string }[]; total: number; unique: number };
    expect(notes.byKind.map((group) => group.kind)).toContain("skipped-page");
    expect(notes.unique).toBeLessThanOrEqual(notes.total);
    log.mockRestore();
  }, 60_000);
  it("rejects --verbose combined with --json", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await main(["build", "--verbose", "--json"])).toBe(1);
    expect(err).toHaveBeenCalledWith(
      expect.stringContaining("kamski: --verbose and --json cannot be combined"),
    );
    err.mockRestore();
  });
});

describe("cli check", () => {
  it("reports a fresh client with exit code 0", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await main(["check", miniPlain])).toBe(0);
    expect(log).toHaveBeenCalledWith("generated client is fresh");
    log.mockRestore();
  });

  it("reports a stale client with exit code 1", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await main(["check", join(miniPlain, "stale")])).toBe(1);
    expect(error).toHaveBeenCalledWith("kamski: generated client is stale");
    error.mockRestore();
  });
});

describe("cli analyze", () => {
  it("reports the built bundle and enforces a gzip budget", async () => {
    const root = await copyFixture("mini-plain");
    await mkdir(join(root, "dist", "assets"), { recursive: true });
    await writeFile(join(root, "dist", "assets", "client.js"), "export const x = 1;\n");
    await mkdir(join(root, ".kamski", "internal", "server"), { recursive: true });
    await writeFile(join(root, ".kamski", "internal", "server", "entry-server.js"), "export {};");
    await writeFile(join(root, ".kamski", "content.ts"), "export {};\n");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await main(["analyze", root])).toBe(0);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("bundle total: 1 file(s)"));
    expect(log).toHaveBeenCalledWith(expect.stringContaining("bundle server: 10 bytes"));
    expect(log).toHaveBeenCalledWith(expect.stringContaining("content generated: 11 bytes"));
    expect(await main(["analyze", root, "--json"])).toBe(0);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"totalGzipBytes"'));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"contentRuntime": null'));
    expect(await main(["analyze", root, "--budget=1"])).toBe(1);
    expect(err).toHaveBeenCalledWith(expect.stringContaining("exceeds the budget of 1 bytes"));
    expect(await main(["analyze", root, "--budget", "100000"])).toBe(0);
    log.mockRestore();
    err.mockRestore();
  });

  it("rejects analyze without build output and with bad options", async () => {
    const root = await copyFixture("mini-plain");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await main(["analyze", root])).toBe(1);
    expect(err).toHaveBeenCalledWith(expect.stringContaining("run kamski build first"));
    expect(await main(["analyze", root, "--nope"])).toBe(1);
    expect(err).toHaveBeenCalledWith(
      expect.stringContaining("known options are --json and --budget"),
    );
    expect(await main(["analyze", root, "--budget"])).toBe(1);
    expect(err).toHaveBeenCalledWith(expect.stringContaining("--budget requires a value"));
    expect(await main(["analyze", root, "--budget", "0"])).toBe(1);
    expect(err).toHaveBeenCalledWith(expect.stringContaining("invalid budget"));
    expect(await main(["analyze", root, "--budget=10", "--budget=20"])).toBe(1);
    expect(err).toHaveBeenCalledWith(expect.stringContaining('duplicate option "--budget"'));
    err.mockRestore();
  });
});
