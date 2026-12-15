import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vite-plus/test";
import { main } from "../src/build/routes-cli.ts";

const here = dirname(fileURLToPath(import.meta.url)),
  fixtures = (name: string): string => join(here, "fixtures", name);

describe("kamski-routes command", () => {
  it("prints usage for --help and -h", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await expect(main(["--help"])).resolves.toBe(0);
      await expect(main(["-h"])).resolves.toBe(0);
      expect(log).toHaveBeenCalledWith("usage: kamski-routes <endpointsDir> <outFile>");
    } finally {
      log.mockRestore();
    }
  });

  it("rejects a wrong argument count with usage", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(main([])).resolves.toBe(1);
      await expect(main(["only"])).resolves.toBe(1);
      await expect(main(["a", "b", "c"])).resolves.toBe(1);
      expect(error).toHaveBeenCalledWith(
        "kamski-routes: expected an endpoints directory and an output file\nusage: kamski-routes <endpointsDir> <outFile>",
      );
    } finally {
      error.mockRestore();
    }
  });

  it("generates the route table and reports each route", async () => {
    const dir = await mkdtemp(join(tmpdir(), "backend-routes-cli-")),
      log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const outFile = join(dir, "routes.generated.ts");
      await expect(main([fixtures("endpoints-basic"), outFile])).resolves.toBe(0);
      expect(log).toHaveBeenCalledWith("route GET /health (health.ts)");
      expect(log).toHaveBeenCalledWith("route GET /users/[id] (get-user.ts)");
      expect(log).toHaveBeenCalledWith(`wrote ${outFile}`);
      const written = await readFile(outFile, "utf8");
      expect(written).toContain("export const endpoints: Endpoint[]");
      expect(written).toContain("export const routes: RouteEntry[]");
    } finally {
      log.mockRestore();
      await rm(dir, { force: true, recursive: true });
    }
  });

  it("reports generation failures with a nonzero exit code", async () => {
    const dir = await mkdtemp(join(tmpdir(), "backend-routes-cli-")),
      error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(
        main([fixtures("endpoints-dup"), join(dir, "routes.generated.ts")]),
      ).resolves.toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("kamski-routes: duplicate route"));
      await expect(main([join(dir, "missing"), join(dir, "routes.generated.ts")])).resolves.toBe(1);
      await expect(
        main([fixtures("endpoints-throw"), join(dir, "routes.generated.ts")]),
      ).resolves.toBe(1);
      expect(error).toHaveBeenCalledWith("kamski-routes: endpoint exploded");
    } finally {
      error.mockRestore();
      await rm(dir, { force: true, recursive: true });
    }
  });
});
