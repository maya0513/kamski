import type { IslandInstance } from "./island.ts";
import { documentParts, type DocumentOptions } from "./render.ts";
import { navigationSpread } from "../routing/navigation.ts";
import type { RuntimeStreamResult } from "../routing/runtime.ts";

export interface StreamDocumentOptions {
  lang: string;
  loaderSrc: string;
  navigation: boolean;
  transformTail?(tail: string): string;
}

export async function streamDocumentResponse(
  result: RuntimeStreamResult,
  options: StreamDocumentOptions,
): Promise<Response> {
  const { body } = result,
    first = await body.next();
  const encoder = new TextEncoder(),
    documentOptions = (islands: IslandInstance[]): DocumentOptions => ({
      lang: options.lang,
      loaderSrc: options.loaderSrc,
      page: { bodyHtml: "", islands },
      title: result.title,
      ...(result.meta === undefined ? {} : { meta: result.meta }),
      ...navigationSpread({
        islandCount: islands.length,
        loaderSrc: options.loaderSrc,
        navigation: options.navigation,
      }),
    }),
    { head } = documentParts(documentOptions([]));
  let headSent = false,
    firstPending: string | null = null,
    finished = false,
    finalIslands: IslandInstance[] = [];
  if (first.done === true) {
    finished = true;
    finalIslands = first.value;
  } else {
    firstPending = first.value;
  }
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller): Promise<void> {
      if (!headSent) {
        headSent = true;
        if (firstPending !== null) {
          const chunk = firstPending;
          firstPending = null;
          controller.enqueue(encoder.encode(head + chunk));
        } else {
          controller.enqueue(encoder.encode(head));
        }
        return;
      }
      if (firstPending !== null) {
        const chunk = firstPending;
        firstPending = null;
        controller.enqueue(encoder.encode(chunk));
        return;
      }
      if (finished) {
        controller.close();
        return;
      }
      const next = await body.next();
      if (next.done === true) {
        finished = true;
        finalIslands = next.value;
        const { tail } = documentParts(documentOptions(finalIslands)),
          renderedTail = options.transformTail === undefined ? tail : options.transformTail(tail);
        controller.enqueue(encoder.encode(renderedTail));
        return;
      }
      controller.enqueue(encoder.encode(next.value));
    },
    async cancel(): Promise<void> {
      await body.return([]);
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/html; charset=utf-8" },
    status: 200,
  });
}
