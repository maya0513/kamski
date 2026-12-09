import { describe, expect, it } from "vitest";
import { products as seedProducts } from "../data.ts";
import config from "../kamski.config.ts";
import { createCtx, cspNonce, hooks } from "../kamski.server.ts";
import { nonceFor } from "../lib/csp.ts";
import notesFeed from "../feeds/notes.ts";
import { encodePng, generateImages, patternPixels } from "../tools/generate-images.ts";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("app config", () => {
  it("declares the site, CSR navigation, and OpenAPI", () => {
    expect(config.title).toBe("Saurus Institute");
    expect(config.site).toBe("https://saurus.example");
    expect(config.clientNavigation).toBe(true);
    expect(config.openapi?.title).toBe("Saurus Institute API");
  });
});

describe("createCtx", () => {
  it("deep-copies the seed data so apps cannot mutate the seeds", () => {
    const ctx = createCtx();
    expect(ctx.specimens).toHaveLength(9);
    expect(ctx.orders).toEqual([]);
    const first = ctx.products[0];
    if (first === undefined) {
      throw new Error("expected a product");
    }
    first.stock = 999;
    expect(seedProducts[0]?.stock).toBe(14);
    const other = createCtx();
    expect(other.products[0]?.stock).toBe(14);
  });
});

describe("observation hooks", () => {
  it("counts requests, responses, and errors on the ctx it is handed", () => {
    const ctx = createCtx();
    const request = new Request("http://localhost/api/health?x=1");
    hooks.onRequest?.(request, ctx);
    hooks.onRequest?.(request, ctx);
    expect(ctx.hookStats.requests).toBe(2);
    hooks.onResponse?.(new Response(null, { status: 200 }), request, ctx);
    expect(ctx.hookStats.responses).toBe(1);
    expect(ctx.responseLog[0]).toBe("GET /api/health -> 200");
    const error = new Error("boom");
    hooks.onError?.(error, request, ctx);
    expect(ctx.hookStats.errors).toBe(1);
    expect(ctx.responseLog[0]).toBe("ERROR GET /api/health");
  });

  it("keeps only the newest thirty log lines", () => {
    const ctx = createCtx();
    const request = new Request("http://localhost/api/health");
    for (let i = 0; i < 35; i += 1) {
      hooks.onResponse?.(new Response(null, { status: 200 + i }), request, ctx);
    }
    expect(ctx.responseLog).toHaveLength(30);
    expect(ctx.responseLog[0]).toBe("GET /api/health -> 234");
  });

  it("keeps observation state separate between ctx instances", () => {
    const first = createCtx();
    const second = createCtx();
    const request = new Request("http://localhost/api/health");
    hooks.onRequest?.(request, first);
    expect(first.hookStats.requests).toBe(1);
    expect(second.hookStats.requests).toBe(0);
    expect(second.responseLog).toEqual([]);
  });
});

describe("cspNonce", () => {
  it("hands the framework the same per-request nonce the middleware stamps", () => {
    const request = new Request("http://localhost/live");
    const first = cspNonce(request);
    expect(first).toBe(nonceFor(request));
    expect(cspNonce(request)).toBe(first);
    expect(cspNonce(new Request("http://localhost/live"))).not.toBe(first);
  });
});

describe("notes feed", () => {
  it("maps the seed articles to feed items", async () => {
    const items = await notesFeed.items({ ctx: createCtx() });
    expect(items).toHaveLength(3);
    expect(items[0]).toEqual({
      date: "2026-11-18",
      description:
        "What six weeks at Sector 7 taught us about mud, patience, and jackets made of plaster.",
      link: "https://saurus.example/notes/first-field-season",
      title: "Notes from our first field season",
    });
    expect(notesFeed.declaration.path).toBe("/notes.xml");
  });
});

describe("image generation tool", () => {
  it("encodes a valid PNG", () => {
    const png = encodePng(4, 3, patternPixels(4, 3, "#3f7ab3"));
    expect(png.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(png.readUInt32BE(16)).toBe(4);
    expect(png.readUInt32BE(20)).toBe(3);
  });

  it("paints a framed stripe pattern with an opaque alpha channel", () => {
    const pixels = patternPixels(120, 90, "#b3543f");
    expect(pixels).toHaveLength(120 * 90 * 4);
    expect(pixels[3]).toBe(255);
    const corner = pixels[0] as number;
    const middle = pixels[(45 * 120 + 60) * 4] as number;
    expect(corner).not.toBe(middle);
  });

  it("generates one image per specimen and product plus a hero", () => {
    const dir = mkdtempSync(join(tmpdir(), "saurus-images-"));
    const written = generateImages(dir);
    expect(written).toHaveLength(16);
    const hero = readFileSync(join(dir, "hero.png"));
    expect(hero.readUInt32BE(16)).toBe(1600);
    expect(hero.readUInt32BE(20)).toBe(900);
  });

  it("regenerates the app images through the CLI entry", async () => {
    await import("../tools/run-generate-images.ts");
    const hero = readFileSync(join("images", "hero.png"));
    expect(hero.readUInt32BE(16)).toBe(1600);
    expect(hero.readUInt32BE(20)).toBe(900);
  });
});
