import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { resolveConfig, textResponse } from "@kamski-js/frontend/internal";
import type { DevContext } from "../src/dev/dev.ts";
import {
  devAssetsResponse,
  devGeneratedAndPublicResponse,
  sendText,
} from "../src/dev/dev-static.ts";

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

describe("sendText and textResponse", () => {
  it("writes the plain text content type header", () => {
    const writeHead = vi.fn(),
      end = vi.fn();
    sendText({ end, writeHead } as unknown as ServerResponse, 418, "teapot");
    expect(writeHead).toHaveBeenCalledWith(418, {
      "cache-control": "private, no-store",
      "content-type": "text/plain; charset=utf-8",
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
    });
    expect(end).toHaveBeenCalledWith("teapot");
  });

  it("builds a plain text Response", async () => {
    const response = textResponse(404, "not found");
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await response.text()).toBe("not found");
  });
});

describe("devGeneratedAndPublicResponse", () => {
  it("serves public xml files with the xml content type", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-devstatic-")),
      workDir = join(root, ".kamski");
    await mkdir(join(root, "public"), { recursive: true });
    await writeFile(join(root, "public", "data.xml"), "<doc/>");
    const response = await devGeneratedAndPublicResponse(fakeCtx(root, workDir), "/data.xml");
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    expect(await response?.text()).toBe("<doc/>");
  });

  it("probes the same public file candidates as the runtime", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-devstatic-")),
      workDir = join(root, ".kamski");
    await mkdir(join(root, "public", "guide"), { recursive: true });
    await writeFile(join(root, "public", "about.html"), "about-body");
    await writeFile(join(root, "public", "guide", "index.html"), "guide-body");
    await writeFile(join(root, "public", "index.html"), "home-body");
    const ctx = fakeCtx(root, workDir);
    const about = await devGeneratedAndPublicResponse(ctx, "/about");
    expect(await about?.text()).toBe("about-body");
    const guide = await devGeneratedAndPublicResponse(ctx, "/guide");
    expect(await guide?.text()).toBe("guide-body");
    const home = await devGeneratedAndPublicResponse(ctx, "/");
    expect(await home?.text()).toBe("home-body");
    expect(await devGeneratedAndPublicResponse(ctx, "/nowhere")).toBeNull();
  });

  it("does not serve generated images for paths outside the images prefix", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-devstatic-")),
      workDir = join(root, ".kamski");
    await mkdir(join(workDir, "images"), { recursive: true });
    await writeFile(join(workDir, "images", "cat.png"), "png-bytes");
    await mkdir(join(root, "public"), { recursive: true });
    const response = await devGeneratedAndPublicResponse(fakeCtx(root, workDir), "/abcdefgcat.png");
    expect(response).toBeNull();
  });
});

describe("devAssetsResponse", () => {
  it("serves asset files and answers a plain 404 for missing ones", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-devstatic-")),
      workDir = join(root, ".kamski");
    await mkdir(join(root, "assets"), { recursive: true });
    await writeFile(join(root, "assets", "client.js"), "export {};");
    const ctx = fakeCtx(root, workDir);
    const hit = await devAssetsResponse(ctx, "/assets/client.js", "GET");
    expect(hit?.status).toBe(200);
    expect(hit?.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(await hit?.text()).toBe("export {};");
    const miss = await devAssetsResponse(ctx, "/assets/missing.js", "HEAD");
    expect(miss?.status).toBe(404);
    expect(await miss?.text()).toBe("not found");
    expect(await devAssetsResponse(ctx, "/style.css", "GET")).toBeNull();
    expect(await devAssetsResponse(ctx, "/assets/client.js", "POST")).toBeNull();
  });
});

describe("dev static user _headers rules", () => {
  it("applies rules to public, generated, feed, and asset responses", async () => {
    const root = await mkdtemp(join(tmpdir(), "kamski-devstatic-")),
      workDir = join(root, ".kamski");
    await mkdir(join(root, "public"), { recursive: true });
    await mkdir(join(root, "assets"), { recursive: true });
    await mkdir(join(workDir, "internal", "images"), { recursive: true });
    await writeFile(
      join(root, "public", "_headers"),
      [
        "/style.css",
        "\tCache-Control: public, max-age=3600",
        "/*.html",
        "\tX-Static-Page: yes",
        "\t! X-Frame-Options",
        "/images/*",
        "\tX-Generated-Image: yes",
        "/feed.xml",
        "\tX-Feed: yes",
        "/assets/*",
        "\tX-Asset: yes",
        "/cat.png",
        "\tX-Wrong-Path: yes",
        "/client.js",
        "\tX-Wrong-Path: yes",
        "",
      ].join("\n"),
    );
    await writeFile(join(root, "public", "style.css"), "body{}");
    await writeFile(join(root, "public", "guide.html"), "guide-body");
    await writeFile(join(root, "assets", "client.js"), "export {};");
    await writeFile(join(workDir, "internal", "images", "cat.png"), "png-bytes");
    const ctx = fakeCtx(root, workDir);
    ctx.status = {
      state: {
        feeds: new Map([["/feed.xml", "<rss/>"]]),
        pluginOutputs: new Map([
          ["/robots.txt", "User-agent: *\n"],
          ["/.well-known/security.txt", "Contact: mailto:security@example.test\n"],
          ["/manifest.webmanifest", "{}"],
        ]),
      },
    } as unknown as DevContext["status"];
    const style = await devGeneratedAndPublicResponse(ctx, "/style.css");
    expect(style?.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(style?.headers.get("referrer-policy")).toBe("same-origin");
    const guide = await devGeneratedAndPublicResponse(ctx, "/guide");
    expect(guide?.headers.get("x-static-page")).toBe("yes");
    expect(guide?.headers.get("x-frame-options")).toBeNull();
    expect(guide?.headers.get("content-security-policy")).toContain("default-src 'self'");
    const image = await devGeneratedAndPublicResponse(ctx, "/images/cat.png");
    expect(image?.headers.get("x-generated-image")).toBe("yes");
    expect(image?.headers.get("x-wrong-path")).toBeNull();
    const feed = await devGeneratedAndPublicResponse(ctx, "/feed.xml");
    expect(feed?.headers.get("x-feed")).toBe("yes");
    expect(feed?.headers.get("content-type")).toBe("application/rss+xml; charset=utf-8");
    const asset = await devAssetsResponse(ctx, "/assets/client.js", "GET");
    expect(asset?.headers.get("x-asset")).toBe("yes");
    expect(asset?.headers.get("x-wrong-path")).toBeNull();
    expect(asset?.headers.get("x-content-type-options")).toBe("nosniff");
    const robots = await devGeneratedAndPublicResponse(ctx, "/robots.txt");
    expect(robots?.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await robots?.text()).toBe("User-agent: *\n");
    const security = await devGeneratedAndPublicResponse(ctx, "/.well-known/security.txt");
    expect(await security?.text()).toBe("Contact: mailto:security@example.test\n");
    const manifest = await devGeneratedAndPublicResponse(ctx, "/manifest.webmanifest");
    expect(manifest?.headers.get("content-type")).toBe("application/octet-stream");
    expect(await devGeneratedAndPublicResponse(ctx, "/_headers")).toBeNull();
  });
});
