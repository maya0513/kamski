import type { Server } from "node:http";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { closeServer, fakeModule, portOf, startFakeServer } from "./dev.test-helpers.ts";

async function startServer(withState: boolean): Promise<{ server: Server; root: string }> {
  const { root, server } = await startFakeServer(fakeModule(), {
    feeds: new Map([["/feed.xml", "<rss>generated defineFeed</rss>"]]),
    setup: async (rootDir) => {
      await mkdir(join(rootDir, ".kamski", "internal", "images"), { recursive: true });
      await writeFile(join(rootDir, ".kamski", "internal", "images", "hero.png"), "generated-png");
      await mkdir(join(rootDir, "public"), { recursive: true });
      await writeFile(join(rootDir, "public", "feed.xml"), "public decoy feed");
    },
    ...(withState ? {} : { statusError: "build failed" }),
  });
  return { root, server };
}

describe("dev serving of generated feeds and images", () => {
  let server: Server;
  beforeAll(async () => {
    ({ server } = await startServer(true));
  });
  afterAll(async () => {
    await closeServer(server);
  });

  it("serves the generated feed ahead of the public file with the same path", async () => {
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/feed.xml`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/rss+xml");
    expect(await res.text()).toBe("<rss>generated defineFeed</rss>");
  });

  it("serves generated images from the staging directory", async () => {
    const res = await fetch(`http://127.0.0.1:${portOf(server)}/images/hero.png`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("image/png");
    expect(await res.text()).toBe("generated-png");
  });

  it("falls through for unknown images and feed paths", async () => {
    const image = await fetch(`http://127.0.0.1:${portOf(server)}/images/missing.png`);
    expect(image.status).toBe(404);
    const feed = await fetch(`http://127.0.0.1:${portOf(server)}/other.xml`);
    expect(feed.status).toBe(404);
  });
});

describe("dev serving while the build is broken", () => {
  let server: Server;
  beforeAll(async () => {
    ({ server } = await startServer(false));
  });
  afterAll(async () => {
    await closeServer(server);
  });

  it("still serves generated images, and public files shadow the error for feeds", async () => {
    const image = await fetch(`http://127.0.0.1:${portOf(server)}/images/hero.png`);
    expect(image.status).toBe(200);
    expect(await image.text()).toBe("generated-png");
    const feed = await fetch(`http://127.0.0.1:${portOf(server)}/feed.xml`);
    expect(feed.status).toBe(200);
    expect(await feed.text()).toBe("public decoy feed");
  });
});
