import { bench, group, run } from "mitata";
import { h, type ComponentChildren } from "preact";
import { AsyncBoundary, renderPageResolved, renderPageStream } from "../src/render/stream.ts";
import { streamDocumentResponse } from "../src/render/stream-document.ts";
import type { RuntimeStreamResult } from "../src/routing/runtime.ts";

function boundary(index: number): ComponentChildren {
  return h(AsyncBoundary, {
    children: async (): Promise<ComponentChildren> =>
      h("section", null, h("h2", null, `section ${index}`), h("p", null, "resolved content")),
    fallback: h("p", null, `waiting ${index}`),
  });
}

function StreamPage(): ComponentChildren {
  return h(
    "main",
    null,
    h("h1", null, "stream"),
    Array.from({ length: 20 }, (_, i) => h("p", { key: i }, `paragraph ${i}`)),
    Array.from({ length: 10 }, (_, i) => boundary(i)),
  );
}

function PlainPage(): ComponentChildren {
  return h(
    "main",
    null,
    h("h1", null, "plain"),
    Array.from({ length: 20 }, (_, i) => h("p", { key: i }, `paragraph ${i}`)),
  );
}

async function drain(body: AsyncGenerator<string, unknown, undefined>): Promise<void> {
  const step = await body.next();
  if (step.done !== true) {
    await drain(body);
  }
}

function streamResult(): RuntimeStreamResult {
  return { body: renderPageStream(h(StreamPage, null)), meta: undefined, title: "bench" };
}

group("streaming ssr", () => {
  bench("renderPageStream shell (first chunk, 10 boundaries)", async () => {
    const body = renderPageStream(h(StreamPage, null));
    await body.next();
    await body.return([]);
  });
  bench("renderPageStream total (10 resolved boundaries)", async () => {
    await drain(renderPageStream(h(StreamPage, null)));
  });
  bench("renderPageStream total (plain page, no boundaries)", async () => {
    await drain(renderPageStream(h(PlainPage, null)));
  });
  bench("renderPageResolved total (10 resolved boundaries)", async () => {
    await renderPageResolved(h(StreamPage, null));
  });
  bench("streamDocumentResponse shell (first read)", async () => {
    const response = await streamDocumentResponse(streamResult(), {
      lang: "en",
      loaderSrc: "/assets/client.js",
      navigation: "document",
    });
    const reader = (response.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    await reader.cancel();
  });
  bench("streamDocumentResponse total (read to end)", async () => {
    const response = await streamDocumentResponse(streamResult(), {
      lang: "en",
      loaderSrc: "/assets/client.js",
      navigation: "document",
    });
    await response.text();
  });
});

await run();
