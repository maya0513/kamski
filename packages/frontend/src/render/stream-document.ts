import type { PwaConfig } from "../config-pwa.ts";
import type { NavigationMode } from "../routing/page-declaration.ts";
import type { RuntimeStreamResult } from "../routing/runtime-result.ts";
import { htmlHeaders } from "../routing/security-headers.ts";
import type { IslandInstance } from "./island.ts";
import { documentParts, type DocumentAlternate } from "./render.ts";

export interface StreamDocumentOptions {
  alternates?: readonly DocumentAlternate[] | undefined;
  csp?: string | undefined;
  defaultAlternateHref?: string | undefined;
  lang: string;
  loaderSrc: string;
  navigation: NavigationMode;
  pathname?: string | undefined;
  pwa?: Pick<PwaConfig, "themeColor"> | undefined;
  scriptNonce?: string | undefined;
  site?: string | undefined;
  stylesheets?: readonly string[] | undefined;
  transformTail?: ((tail: string, nonce: string | undefined) => string) | undefined;
}

export async function streamDocumentResponse(
  stream: RuntimeStreamResult,
  options: StreamDocumentOptions,
): Promise<Response> {
  const iterator = stream.body[Symbol.asyncIterator](),
    first = await iterator.next(),
    encoder = new TextEncoder();
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    async cancel(): Promise<void> {
      cancelled = true;
      await iterator.return?.();
    },
    async start(controller): Promise<void> {
      const headParts = documentParts({
        alternates: options.alternates,
        clientEnv: stream.clientEnv,
        defaultAlternateHref: options.defaultAlternateHref,
        lang: options.lang,
        loaderSrc: options.loaderSrc,
        meta: stream.meta,
        navigationSrc: options.navigation === "swap" ? options.loaderSrc : undefined,
        page: { bodyHtml: "", islands: [] },
        pathname: options.pathname,
        pwa: options.pwa,
        scriptNonce: options.scriptNonce,
        site: options.site,
        stylesheets: options.stylesheets,
        title: stream.title,
      });
      const pump = async (): Promise<IslandInstance[]> => {
        const step = await iterator.next();
        if (cancelled) {
          return [];
        }
        if (step.done === true) {
          return Array.isArray(step.value) ? step.value : [];
        }
        controller.enqueue(encoder.encode(step.value));
        const islands = await pump();
        return islands;
      };
      let islands: IslandInstance[] = [];
      if (first.done === true) {
        if (Array.isArray(first.value)) {
          islands = first.value;
        }
        controller.enqueue(encoder.encode(headParts.head));
      } else {
        controller.enqueue(encoder.encode(headParts.head + first.value));
        islands = await pump();
      }
      if (cancelled) {
        return;
      }
      const tailParts = documentParts({
          alternates: options.alternates,
          clientEnv: stream.clientEnv,
          defaultAlternateHref: options.defaultAlternateHref,
          lang: options.lang,
          loaderSrc: options.loaderSrc,
          meta: stream.meta,
          navigationSrc: options.navigation === "swap" ? options.loaderSrc : undefined,
          page: { bodyHtml: "", islands },
          pathname: options.pathname,
          pwa: options.pwa,
          scriptNonce: options.scriptNonce,
          site: options.site,
          stylesheets: options.stylesheets,
          title: stream.title,
        }),
        tail = options.transformTail?.(tailParts.tail, options.scriptNonce) ?? tailParts.tail;
      controller.enqueue(encoder.encode(tail));
      controller.close();
    },
  });
  return new Response(body, { headers: htmlHeaders(options.csp), status: 200 });
}
