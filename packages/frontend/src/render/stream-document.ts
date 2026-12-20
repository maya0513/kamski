import type { IslandInstance } from "./island.ts";
import { documentHead, documentTail } from "./render.ts";
import { navigationSpread, type NavigationKind } from "../routing/navigation.ts";
import { htmlHeaders } from "../routing/security-headers.ts";
import type { RuntimeStreamResult } from "../routing/runtime-result.ts";

export interface StreamDocumentOptions {
  csp?: string | undefined;
  lang: string;
  loaderSrc: string;
  stylesheets?: readonly string[] | undefined;
  navigation: NavigationKind;
  scriptNonce?: string | undefined;
  alternates?: readonly { locale: string; href: string }[] | undefined;
  defaultAlternateHref?: string | undefined;
  transformTail?: ((tail: string, nonce: string | undefined) => string) | undefined;
  pathname?: string | undefined;
  site?: string | undefined;
  pwa?: { themeColor: string } | undefined;
}

export async function streamDocumentResponse(
  result: RuntimeStreamResult,
  options: StreamDocumentOptions,
): Promise<Response> {
  const { body } = result,
    first = await body.next();
  const encoder = new TextEncoder(),
    head = documentHead({
      lang: options.lang,
      title: result.title,
      ...(result.meta === undefined ? {} : { meta: result.meta }),
      ...(options.pathname === undefined ? {} : { pathname: options.pathname }),
      ...(options.site === undefined ? {} : { site: options.site }),
      ...(options.pwa === undefined ? {} : { pwa: options.pwa }),
      ...(options.alternates === undefined ? {} : { alternates: options.alternates }),
      ...(options.defaultAlternateHref === undefined
        ? {}
        : { defaultAlternateHref: options.defaultAlternateHref }),
      ...(options.stylesheets === undefined ? {} : { stylesheets: options.stylesheets }),
    }),
    tailFor = (islands: IslandInstance[]): string =>
      documentTail({
        ...(options.pwa === undefined ? {} : { pwa: options.pwa }),
        loaderSrc: options.loaderSrc,
        scriptNonce: options.scriptNonce,
        page: { bodyHtml: "", islands },
        title: result.title,
        ...navigationSpread({
          islandCount: islands.length,
          loaderSrc: options.loaderSrc,
          navigation: options.navigation,
        }),
      });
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
        if (firstPending === null) {
          controller.enqueue(encoder.encode(head));
        } else {
          const chunk = firstPending;
          firstPending = null;
          controller.enqueue(encoder.encode(head + chunk));
        }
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
        const tail = tailFor(finalIslands),
          renderedTail =
            options.transformTail === undefined
              ? tail
              : options.transformTail(tail, options.scriptNonce);
        controller.enqueue(encoder.encode(renderedTail));
        return;
      }
      controller.enqueue(encoder.encode(next.value));
    },
    async cancel(): Promise<void> {
      await body.return([]);
    },
  });
  return new Response(stream, { headers: htmlHeaders(options.csp), status: 200 });
}
