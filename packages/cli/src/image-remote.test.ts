import { createServer, type RequestListener, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { defaultImageTransformer } from "@kamski-js/images";
import { fetchRemoteImage } from "./build/image-remote.ts";
import { FAKE_TRANSFORMER, makeImageApp, runGenerate } from "./image.test-helpers.ts";

async function serve(handler: RequestListener): Promise<{
  server: Server;
  url: string;
}> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("server has no address");
  }
  return { server, url: `http://127.0.0.1:${address.port}` };
}

describe("remote images", () => {
  it("fetches, optimizes, and manifests a declared remote image", async () => {
    const png = await defaultImageTransformer.encode(
      { data: new Uint8ClampedArray(8 * 6 * 4).fill(180), height: 6, width: 8 },
      "png",
      80,
    );
    const { server, url } = await serve((_req, res) => {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(png);
    });
    try {
      const root = await makeImageApp({});
      const config = {
        ...resolveConfig({ images: { formats: ["webp"] } }),
        images: {
          formats: ["webp" as const],
          remote: { "hero.png": `${url}/hero.png?token=secret` },
        },
      };
      const { files, manifest } = await runGenerate(root, config);
      expect((manifest as Record<string, { width: number }>)["hero.png"]?.width).toBe(8);
      expect(files).toContain("images/hero.png");
      expect(files).toContain("images/hero-8w.webp");
    } finally {
      server.close();
    }
  });

  it("re-encodes the source-size source-format variant of a remote image", async () => {
    const { server, url } = await serve((_req, res) => {
      res.writeHead(200, { "content-type": "image/png" });
      res.end("8x6");
    });
    try {
      const root = await makeImageApp({ "fake-transformer.ts": FAKE_TRANSFORMER });
      const config = {
        ...resolveConfig({
          images: { quality: 70, transformer: "fake-transformer.ts", widths: [4] },
        }),
        images: {
          quality: 70,
          remote: { "hero.png": `${url}/hero.png` },
          transformer: "fake-transformer.ts",
          widths: [4],
        },
      };
      const { files, manifest, staging } = await runGenerate(root, config);
      expect(files).toContain("images/hero.png");
      expect(manifest).toEqual({
        "hero.png": {
          height: 6,
          variants: [
            { format: "webp", src: "/images/hero-4w.webp", width: 4 },
            { format: "png", src: "/images/hero-4w.png", width: 4 },
            { format: "webp", src: "/images/hero-8w.webp", width: 8 },
            { format: "png", src: "/images/hero.png", width: 8 },
          ],
          width: 8,
        },
      });
      const sourceSize = await readFile(join(staging, "images", "hero.png"), "utf8");
      expect(sourceSize).toBe("enc:png:8x6:q70");
    } finally {
      server.close();
    }
  });

  it("names the declaration when the remote answer fails", async () => {
    const { server, url } = await serve((_req, res) => {
      res.writeHead(404);
      res.end("nope");
    });
    try {
      await expect(fetchRemoteImage("hero.png", `${url}/hero.png?token=secret`)).rejects.toThrow(
        'remote image "hero.png" answered HTTP 404',
      );
      await expect(
        fetchRemoteImage("hero.png", `${url}/hero.png?token=secret`),
      ).rejects.not.toThrow("secret");
    } finally {
      server.close();
    }
  });

  it("names the declaration when a validated https remote cannot be fetched", async () => {
    const { server, url } = await serve((_req, res) => {
      res.end("unreachable");
    });
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
    const root = await makeImageApp({});
    const config = resolveConfig({
      images: { remote: { "hero.png": `${url.replace("http:", "https:")}/hero.png` } },
    });
    await expect(runGenerate(root, config)).rejects.toThrow(
      'remote image "hero.png" could not be fetched',
    );
  });

  it("rejects a remote name that collides with a local image", async () => {
    const root = await makeImageApp({ "images/hero.png": "8x6" });
    const config = resolveConfig({
      images: { remote: { "hero.png": "https://cdn.example/hero.png" } },
    });
    await expect(runGenerate(root, config)).rejects.toThrow(
      'remote image "hero.png" collides with the local image',
    );
  });
});
