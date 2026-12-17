import { createServer, type RequestListener, type Server } from "node:http";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { defaultImageTransformer } from "@kamski-js/images";
import { fetchRemoteImage } from "./build/image-remote.ts";
import { makeImageApp, runGenerate } from "./image.test-helpers.ts";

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
      const config = resolveConfig({
        images: { formats: ["webp"], remote: { "hero.png": `${url}/hero.png?token=secret` } },
      });
      const { files, manifest } = await runGenerate(root, config);
      expect((manifest as Record<string, { width: number }>)["hero.png"]?.width).toBe(8);
      expect(files).toContain("images/hero.png");
      expect(files).toContain("images/hero-8w.webp");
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
