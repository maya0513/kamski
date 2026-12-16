import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "../src/config.ts";
import { createWorker } from "../src/server/cloudflare.ts";
import { fakeEntry } from "./runtime-helpers.ts";

describe("worker asset hit cache bounds", () => {
  it("evicts old asset hits beyond the entry bound", async () => {
    const calls: string[] = [];
    const assets = {
      fetch: async (request: Request): Promise<Response> => {
        calls.push(new URL(request.url).pathname);
        return new Response("asset", { headers: { "content-type": "text/plain" } });
      },
    };
    const worker = createWorker({
      config: resolveConfig(),
      entry: fakeEntry(),
      hasError: false,
      hasNotfound: false,
      pages: [],
    });
    const fill = async (i: number): Promise<void> => {
      if (i >= 513) {
        return;
      }
      const response = await worker.fetch(new Request(`http://localhost/asset-${i}.txt`), {
        ASSETS: assets,
      });
      expect(await response.text()).toBe("asset");
      await fill(i + 1);
    };
    await fill(0);
    const callsAfterFill = calls.length;
    const evicted = await worker.fetch(new Request("http://localhost/asset-0.txt"), {
      ASSETS: assets,
    });
    expect(await evicted.text()).toBe("asset");
    expect(calls.length).toBe(callsAfterFill + 1);
    const kept = await worker.fetch(new Request("http://localhost/asset-512.txt"), {
      ASSETS: assets,
    });
    expect(await kept.text()).toBe("asset");
    expect(calls.length).toBe(callsAfterFill + 1);
  });

  it("serves an asset larger than the cache without storing it", async () => {
    let calls = 0;
    const body = new Uint8Array(32 * 1024 * 1024 + 1);
    const assets = {
      fetch: async (): Promise<Response> => {
        calls += 1;
        return new Response(body, { headers: { "content-type": "application/octet-stream" } });
      },
    };
    const worker = createWorker({
      config: resolveConfig(),
      entry: fakeEntry(),
      hasError: false,
      hasNotfound: false,
      pages: [],
    });
    const first = await worker.fetch(new Request("http://localhost/big.bin"), {
      ASSETS: assets,
    });
    expect((await first.arrayBuffer()).byteLength).toBe(body.byteLength);
    const second = await worker.fetch(new Request("http://localhost/big.bin"), {
      ASSETS: assets,
    });
    expect((await second.arrayBuffer()).byteLength).toBe(body.byteLength);
    expect(calls).toBe(2);
  });

  it("records a shared hit once", async () => {
    const assets = {
      fetch: async (): Promise<Response> => {
        await new Promise((resolvePromise) => {
          setTimeout(resolvePromise, 10);
        });
        return new Response("shared", { headers: { "content-type": "text/plain" } });
      },
    };
    const worker = createWorker({
      config: resolveConfig(),
      entry: fakeEntry(),
      hasError: false,
      hasNotfound: false,
      pages: [],
    });
    const [a, b] = await Promise.all([
      worker.fetch(new Request("http://localhost/shared.txt"), { ASSETS: assets }),
      worker.fetch(new Request("http://localhost/shared.txt"), { ASSETS: assets }),
    ]);
    expect(await a.text()).toBe("shared");
    expect(await b.text()).toBe("shared");
    const again = await worker.fetch(new Request("http://localhost/shared.txt"), {
      ASSETS: assets,
    });
    expect(await again.text()).toBe("shared");
  });
});
