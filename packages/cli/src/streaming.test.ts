import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { h } from "preact";
import {
  createRouter,
  createRuntimeHandler,
  type IslandInstance,
  type KamskiConfig,
  renderPage,
  resolveConfig,
  type RuntimeApp,
  type RuntimeEntry,
  type RuntimeStreamResult,
} from "@kamski-js/frontend/internal";

import { startServer, type RuntimeServer } from "@kamski-js/frontend/node";

import { builtFixture } from "./fixture.test-helpers.ts";

async function readRest(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  decoder: TextDecoder,
  acc: string,
): Promise<string> {
  const { done, value } = await reader.read();
  if (done) {
    return acc;
  }
  return readRest(reader, decoder, acc + decoder.decode(value, { stream: true }));
}

async function readIncrementally(
  response: Response,
): Promise<{ firstChunk: string; full: string }> {
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  const first = await reader.read();
  const firstChunk = first.done ? "" : decoder.decode(first.value, { stream: true });
  const full = await readRest(reader, decoder, firstChunk);
  return { firstChunk, full };
}

describe("streaming pages in the mini-stream fixture", () => {
  let server: RuntimeServer;
  let base = "";
  let appDir = "";
  beforeAll(async () => {
    appDir = await builtFixture("mini-stream");
    server = await startServer(appDir, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("writes fully resolved HTML for a static page with a boundary", async () => {
    const html = await readFile(join(appDir, "dist", "index.html"), "utf8");
    expect(html).toContain("home async content");
    expect(html).not.toContain("loading home");
    expect(html).not.toContain("data-kamski-async-start");
    expect(html).not.toContain("__kamskiAsync");
    expect(html).toContain("side note");
    expect(html).toContain("stream layout");
  });

  it("streams the fallback before the delayed boundary resolves", async () => {
    const response = await fetch(`${base}/live?gate=1`);
    expect(response.status).toBe(200);
    const reading = readIncrementally(response);
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    const released = await fetch(`${base}/api/release`, { method: "POST" });
    expect(released.status).toBe(200);
    const { firstChunk, full } = await reading;
    expect(firstChunk).toContain("loading slow");
    expect(firstChunk).not.toContain("slow content");
    expect(full).toContain("slow content");
    expect(full).toContain("fast content");
    expect(full).toContain("__kamskiAsync(0)");
    expect(full).toContain("note: inside boundary");
    expect(full).toContain("data-kamski-payload");
    expect(full.indexOf("fast content")).toBeLessThan(full.indexOf("slow content"));
  });

  it("returns resolved HTML to swap-navigation requests", async () => {
    const response = await fetch(`${base}/live`, {
      headers: { "x-kamski-navigation": "1" },
    });
    const body = await response.text();
    expect(body).toContain("slow content");
    expect(body).toContain("fast content");
    expect(body).not.toContain("loading slow");
    expect(body).not.toContain("__kamskiAsync");
    expect(body).not.toContain("kamski-async-src");
  });

  it("turns boundary failures into error displays while the page stays 200", async () => {
    const response = await fetch(`${base}/broken`);
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("custom error display");
    expect(body).toContain('data-kamski-async-error="1"');
    expect(body).toContain("internal error");
    expect(body).not.toContain("default boom");
    expect(body).not.toContain("custom boom");
  });

  it("never caches streaming pages even when cache is declared", async () => {
    const first = await (await fetch(`${base}/cached`)).text();
    expect(first).toContain("stream cached count 1");
    const second = await (await fetch(`${base}/cached`)).text();
    expect(second).toContain("stream cached count 2");
    expect(second).toContain("cached async content");
  });
});

async function* bodyGen(
  chunks: string[],
  islands: IslandInstance[] = [],
  error?: Error,
): AsyncGenerator<string, IslandInstance[], undefined> {
  await Promise.resolve();
  for (const chunk of chunks) {
    yield chunk;
  }
  if (error !== undefined) {
    throw error;
  }
  return islands;
}

function streamEntry(result: RuntimeStreamResult | Error): RuntimeEntry {
  return {
    executeBackend: async () => {
      await Promise.resolve();
      return null;
    },
    middleware: null,
    renderRoute: async () => {
      await Promise.resolve();
      return {
        meta: undefined,
        page: renderPage(h("main", null, "error-body")),
        title: "error title",
      };
    },
    renderRuntimeRoute: async () => {
      await Promise.resolve();
      if (result instanceof Error) {
        throw result;
      }
      return { stream: result };
    },
  };
}

describe("runtime streaming responses", () => {
  const config: KamskiConfig = resolveConfig({ title: "stream runtime test" });

  function handlerFor(entry: RuntimeEntry, hasError = false) {
    const app: RuntimeApp = {
      config,
      entry,
      hasError,
      hasNotfound: false,
      pages: createRouter([{ pattern: "/live", value: "/live" }]),
    };
    return createRuntimeHandler(app, async () => {
      await Promise.resolve();
      return null;
    });
  }

  it("assembles head, chunks and tail with the island payload at the end", async () => {
    const islands: IslandInstance[] = [
      { id: 0, name: "Note", props: "{}", src: "/assets/islands/Note.js", trigger: "load" },
    ];
    const handler = handlerFor(
      streamEntry({
        body: bodyGen(["<p>one</p>", "<p>two</p>"], islands),
        meta: { description: "streamed desc" },
        title: "streamed",
      }),
    );
    const response = await handler(new Request("http://localhost/live"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("referrer-policy")).toBe("same-origin");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    const text = await response.text();
    expect(text.startsWith("<!doctype html>")).toBe(true);
    expect(text).toContain("<title>streamed</title>");
    expect(text).toContain('<meta name="description" content="streamed desc">');
    expect(text).toContain("<p>one</p>");
    expect(text).toContain("<p>two</p>");
    expect(text).toContain("data-kamski-payload");
    expect(text.endsWith("</html>\n")).toBe(true);
  });

  it("handles a stream that finishes without yielding", async () => {
    const handler = handlerFor(streamEntry({ body: bodyGen([]), meta: undefined, title: "empty" }));
    const response = await handler(new Request("http://localhost/live"));
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).toContain("<title>empty</title>");
    expect(text).not.toContain("data-kamski-payload");
  });

  it("turns a failure before the first chunk into a 500", async () => {
    const failing = streamEntry({
      body: bodyGen([], [], new Error("early stream failure")),
      meta: undefined,
      title: "x",
    });
    const handler = handlerFor(failing, true);
    const response = await handler(new Request("http://localhost/live"));
    expect(response.status).toBe(500);
    expect(await response.text()).toContain("error-body");
  });

  it("cancels the body generator when the reader cancels", async () => {
    let finalized = false;
    async function* long(): AsyncGenerator<string, IslandInstance[], undefined> {
      try {
        await Promise.resolve();
        yield "<p>first</p>";
        yield "<p>second</p>";
        return [];
      } finally {
        finalized = true;
      }
    }
    const handler = handlerFor(streamEntry({ body: long(), meta: undefined, title: "x" }));
    const response = await handler(new Request("http://localhost/live"));
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    await reader.cancel();
    expect(finalized).toBe(true);
  });
});
