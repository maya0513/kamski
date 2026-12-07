import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { resolveConfig } from "../src/config.ts";
import type { DevContext } from "../src/dev/dev.ts";
import { sendText, serveGeneratedAndPublic } from "../src/dev/dev-static.ts";

function mockRes() {
  const writeHead = vi.fn(),
    end = vi.fn();
  return { end, res: { end, writeHead } as unknown as ServerResponse, writeHead };
}

function fakeCtx(root: string, workDir: string): DevContext {
  return {
    assetsDir: join(root, "assets"),
    bundleFile: join(workDir, "bundle.js"),
    clients: new Set(),
    config: resolveConfig(),
    root,
    status: { error: "not built" },
    stamp: 0,
    vite: null,
    workDir,
  } as unknown as DevContext;
}

describe("sendText", () => {
  it("writes the plain text content type header", () => {
    const { res, writeHead, end } = mockRes();
    sendText(res, 418, "teapot");
    expect(writeHead).toHaveBeenCalledWith(418, {
      "content-type": "text/plain; charset=utf-8",
    });
    expect(end).toHaveBeenCalledWith("teapot");
  });
});

describe("serveGeneratedAndPublic", () => {
  it("serves public xml files with the xml content type", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-devstatic-")),
      workDir = join(root, ".kamski");
    await mkdir(join(root, "public"), { recursive: true });
    await writeFile(join(root, "public", "data.xml"), "<doc/>");
    const { res, writeHead } = mockRes();
    const served = await serveGeneratedAndPublic(fakeCtx(root, workDir), "/data.xml", res);
    expect(served).toBe(true);
    expect(writeHead).toHaveBeenCalledWith(200, {
      "content-type": "application/xml; charset=utf-8",
    });
  });

  it("does not serve generated images for paths outside the images prefix", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-devstatic-")),
      workDir = join(root, ".kamski");
    await mkdir(join(workDir, "images"), { recursive: true });
    await writeFile(join(workDir, "images", "cat.png"), "png-bytes");
    await mkdir(join(root, "public"), { recursive: true });
    const { res, writeHead } = mockRes();
    const served = await serveGeneratedAndPublic(fakeCtx(root, workDir), "/abcdefgcat.png", res);
    expect(served).toBe(false);
    expect(writeHead).not.toHaveBeenCalled();
  });
});
