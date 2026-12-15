import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { transformImage } from "@kamski-js/images";
import config from "../kamski.config.ts";
import { imageInfo, thumbnailSvg } from "../server/image-info.ts";
import { call, logIn, makeApp, type TestApp } from "./helpers.ts";

export function pngBytes(width: number, height: number, total = 64): Uint8Array {
  const bytes = new Uint8Array(Math.max(total, 33));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  view.setUint32(12, 0x49484452);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

export function jpegBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(41);
  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10], 0);
  bytes.set([0xff, 0xc0, 0x00, 0x11, 0x08], 20);
  const view = new DataView(bytes.buffer);
  view.setUint16(25, height);
  view.setUint16(27, width);
  return bytes;
}

function photoFile(name: string, bytes: Uint8Array, type = "image/png"): File {
  return new File([bytes as BlobPart], name, { type });
}

async function signedIn(app: TestApp) {
  return logIn(app, "editor@photodesk.example", "darkroom");
}

function batchForm(photos: File[]): FormData {
  const data = new FormData();
  data.set("title", "Harbour series");
  data.set("photographer", "Rin Sato");
  data.set("contact", "rin@example.org");
  for (const photo of photos) {
    data.append("photos", photo);
  }
  return data;
}

describe("app config", () => {
  it("disables CSP and declares image variants", () => {
    expect(config.csp).toBe(false);
    expect(config.images).toEqual({ quality: 80, widths: [320, 640, 960] });
    expect(config.cloudflare).toEqual({ d1Bindings: ["DB"], r2Bindings: ["PHOTOS"] });
  });
});

describe("image header reading", () => {
  it("reads PNG and JPEG dimensions and scales the thumbnail", () => {
    expect(imageInfo(pngBytes(1600, 900), "image/png")).toEqual({
      format: "png",
      height: 900,
      thumbnailHeight: 180,
      thumbnailWidth: 320,
      width: 1600,
    });
    expect(imageInfo(pngBytes(100, 50), "image/png")?.thumbnailWidth).toBe(100);
    expect(imageInfo(jpegBytes(800, 600), "image/jpeg")).toEqual({
      format: "jpeg",
      height: 600,
      thumbnailHeight: 240,
      thumbnailWidth: 320,
      width: 800,
    });
    const progressive = jpegBytes(640, 480);
    progressive[21] = 0xc2;
    expect(imageInfo(progressive, "image/jpeg")?.width).toBe(640);
  });

  it("rejects unreadable, mismatched, and empty-dimension images", () => {
    expect(imageInfo(new Uint8Array(10), "image/png")).toBeNull();
    expect(imageInfo(pngBytes(10, 10), "image/jpeg")).toBeNull();
    expect(imageInfo(jpegBytes(10, 10), "image/png")).toBeNull();
    expect(imageInfo(pngBytes(10, 10), "image/gif")).toBeNull();
    expect(imageInfo(pngBytes(0, 10), "image/png")).toBeNull();
    expect(imageInfo(pngBytes(10, 0), "image/png")).toBeNull();
    const badChunk = pngBytes(10, 10);
    badChunk[12] = 0;
    expect(imageInfo(badChunk, "image/png")).toBeNull();
    const badLength = pngBytes(10, 10);
    new DataView(badLength.buffer).setUint32(8, 12);
    expect(imageInfo(badLength, "image/png")).toBeNull();
    expect(imageInfo(new Uint8Array([0xff, 0xd8]), "image/jpeg")).toBeNull();
    expect(imageInfo(new Uint8Array([0x00, 0xd8, 0xff, 0xe0]), "image/jpeg")).toBeNull();
    const stray = jpegBytes(10, 10);
    stray[2] = 0x00;
    expect(imageInfo(stray, "image/jpeg")).toBeNull();
    const shortSegment = jpegBytes(10, 10);
    shortSegment[5] = 0x01;
    expect(imageInfo(shortSegment, "image/jpeg")).toBeNull();
    const overrun = jpegBytes(10, 10);
    overrun[4] = 0xff;
    expect(imageInfo(overrun, "image/jpeg")).toBeNull();
    const shortSof = jpegBytes(10, 10);
    shortSof[23] = 0x06;
    expect(imageInfo(shortSof, "image/jpeg")).toBeNull();
    const noSof = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02]);
    expect(imageInfo(noSof, "image/jpeg")).toBeNull();
    expect(imageInfo(jpegBytes(0, 10), "image/jpeg")).toBeNull();
  });

  it("escapes the thumbnail card label", () => {
    const svg = thumbnailSvg({
      height: 900,
      photoName: 'a<b>&"c".png',
      thumbnailHeight: 180,
      thumbnailWidth: 320,
      title: "A <title>",
      width: 1600,
    });
    expect(svg).toContain("A &lt;title&gt; — a&lt;b&gt;&amp;&quot;c&quot;.png");
    expect(svg).toContain("1600×900");
  });
});

describe("batch submission endpoint", () => {
  it("accepts several photos, records dimensions, and numbers the batch", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts/batch", {
      cookie,
      csrf,
      formData: batchForm([
        photoFile("one.png", pngBytes(1600, 900)),
        photoFile("two.jpg", jpegBytes(800, 600), "image/jpeg"),
      ]),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      batchId: string;
      count: number;
      posts: { id: string; thumbnailUrl: string; title: string; width: number }[];
      totalBytes: number;
    };
    expect(body.batchId).toBe("batch-1");
    expect(body.count).toBe(2);
    expect(body.totalBytes).toBe(64 + 41);
    expect(body.posts[0]?.title).toBe("Harbour series 1 of 2");
    expect(body.posts[0]?.width).toBe(1600);
    expect(body.posts[1]?.thumbnailUrl).toBe("/api/thumbnail/post-4");
    expect(app.ctx.posts).toHaveLength(4);
    expect(app.ctx.posts[2]?.batchId).toBe("batch-1");
    const again = await call(app, "POST", "/api/posts/batch", {
      cookie,
      csrf,
      formData: batchForm([photoFile("three.png", pngBytes(100, 100))]),
    });
    expect(((await again.json()) as { batchId: string }).batchId).toBe("batch-2");
  });

  it("rejects anonymous and CSRF-less batches", async () => {
    const app = makeApp();
    const formData = batchForm([photoFile("one.png", pngBytes(10, 10))]);
    expect((await call(app, "POST", "/api/posts/batch", { formData })).status).toBe(401);
    const { cookie } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts/batch", { cookie, formData });
    expect(response.status).toBe(403);
  });

  it("rejects an empty batch and a batch over the file count", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const empty = await call(app, "POST", "/api/posts/batch", {
      cookie,
      csrf,
      formData: batchForm([]),
    });
    expect(empty.status).toBe(400);
    const many = Array.from({ length: 5 }, (_, index) =>
      photoFile(`p${index}.png`, pngBytes(10, 10)),
    );
    const response = await call(app, "POST", "/api/posts/batch", {
      cookie,
      csrf,
      formData: batchForm(many),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; issues: { path: unknown[] }[] };
    expect(body.error).toBe("validation_failed");
    expect(body.issues.some((issue) => issue.path.includes("photos"))).toBe(true);
    expect(app.ctx.posts).toHaveLength(2);
  });

  it("rejects a batch over the total size and a single oversized file", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const heavy = [1, 2, 3, 4].map((index) =>
      photoFile(`heavy${index}.png`, pngBytes(1600, 900, 1_600_000)),
    );
    const response = await call(app, "POST", "/api/posts/batch", {
      cookie,
      csrf,
      formData: batchForm(heavy),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "batch_too_large" });
    const oversized = await call(app, "POST", "/api/posts/batch", {
      cookie,
      csrf,
      formData: batchForm([photoFile("big.png", pngBytes(1600, 900, 2_000_001))]),
    });
    expect(oversized.status).toBe(400);
    const body = (await oversized.json()) as { issues: { path: unknown[] }[] };
    expect(body.issues.some((issue) => issue.path.includes("photos"))).toBe(true);
  });

  it("rejects the whole batch when one photo is unreadable, recording nothing", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const response = await call(app, "POST", "/api/posts/batch", {
      cookie,
      csrf,
      formData: batchForm([
        photoFile("good.png", pngBytes(100, 100)),
        photoFile("fake.png", new Uint8Array(64)),
      ]),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "unreadable_image",
      photoName: "fake.png",
    });
    expect(app.ctx.posts).toHaveLength(2);
    expect(app.ctx.counters.nextBatchSeq).toBe(1);
  });
});

describe("thumbnail endpoint", () => {
  it("serves an SVG thumbnail card for a seed and a submitted post", async () => {
    const app = makeApp();
    const seed = await app.dispatch(new Request("http://localhost/api/thumbnail/post-1"));
    expect(seed.status).toBe(200);
    expect(seed.headers.get("content-type")).toContain("image/svg+xml");
    expect(await seed.text()).toContain("Harbor at dawn");
    const { cookie, csrf } = await signedIn(app);
    await call(app, "POST", "/api/posts/batch", {
      cookie,
      csrf,
      formData: batchForm([photoFile("one.png", pngBytes(1600, 900))]),
    });
    const submitted = await app.dispatch(new Request("http://localhost/api/thumbnail/post-3"));
    expect(await submitted.text()).toContain("1600×900");
  });

  it("serves a transformed JPEG thumbnail for a real uploaded photo", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const bytes = new Uint8Array(
      await readFile(join(import.meta.dirname, "..", "images", "harbor-dawn.png")),
    );
    await call(app, "POST", "/api/posts/batch", {
      cookie,
      csrf,
      formData: batchForm([photoFile("harbor.png", bytes)]),
    });
    const response = await app.dispatch(new Request("http://localhost/api/thumbnail/post-3"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    const thumbnail = new Uint8Array(await response.arrayBuffer());
    expect(Array.from(thumbnail.slice(0, 3))).toEqual([0xff, 0xd8, 0xff]);
    expect(thumbnail.length).toBeLessThan(bytes.length);
  });

  it("serves a transformed JPEG thumbnail for a real uploaded JPEG photo", async () => {
    const app = makeApp();
    const { cookie, csrf } = await signedIn(app);
    const png = new Uint8Array(
      await readFile(join(import.meta.dirname, "..", "images", "harbor-dawn.png")),
    );
    const jpeg = await transformImage(png, { from: "png", to: "jpeg" });
    await call(app, "POST", "/api/posts/batch", {
      cookie,
      csrf,
      formData: batchForm([photoFile("harbor.jpg", jpeg, "image/jpeg")]),
    });
    const response = await app.dispatch(new Request("http://localhost/api/thumbnail/post-3"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    const thumbnail = new Uint8Array(await response.arrayBuffer());
    expect(Array.from(thumbnail.slice(0, 3))).toEqual([0xff, 0xd8, 0xff]);
  });

  it("answers an SVG 404 for an unknown post", async () => {
    const app = makeApp();
    const response = await app.dispatch(new Request("http://localhost/api/thumbnail/post-99"));
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toContain("image/svg+xml");
    expect(await response.text()).toContain("No such photo");
  });
});
