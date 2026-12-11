import type { KamskiConfig } from "../config.ts";
import { renderDocument } from "../render/render.ts";
import { streamDocumentResponse } from "../render/stream-document.ts";
import type { Middleware } from "./middleware.ts";
import type { RuntimeRendered, RuntimeRenderResult } from "./runtime-result.ts";

export interface PageResponseOptions {
  config: KamskiConfig;
  loaderSrc: string;
  transformHtml?: ((html: string) => string) | undefined;
}

export interface PageRenderer {
  renderRoute(
    pattern: string,
    pathname: string,
    params: Record<string, string>,
    config: KamskiConfig,
  ): Promise<RuntimeRenderResult>;
}

export function errorFallbackText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function textResponse(status: number, body: string): Response {
  return new Response(body, {
    headers: {
      "cache-control": "private, no-store",
      "content-type": "text/plain; charset=utf-8",
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
    },
    status,
  });
}

function documentResponse(
  options: PageResponseOptions & { status: number; rendered: RuntimeRendered },
): Response {
  const { config, loaderSrc, rendered } = options,
    html = renderDocument({
      lang: config.lang,
      loaderSrc,
      meta: rendered.meta,
      navigationSrc:
        config.clientNavigation === true && rendered.page.islands.length === 0
          ? loaderSrc
          : undefined,
      page: rendered.page,
      title: rendered.title,
    });
  return new Response(options.transformHtml === undefined ? html : options.transformHtml(html), {
    headers: {
      "cache-control": "private, no-store",
      "content-type": "text/html; charset=utf-8",
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
      "x-frame-options": "SAMEORIGIN",
    },
    status: options.status,
  });
}

export function notFoundResponse(
  options: PageResponseOptions & {
    hasNotfound: boolean;
    renderer: PageRenderer;
  },
): Promise<Response> | Response {
  if (!options.hasNotfound) {
    return textResponse(404, "not found");
  }
  return (async (): Promise<Response> => {
    const rendered = await options.renderer.renderRoute("/404", "/404", {}, options.config);
    if ("page" in rendered) {
      return documentResponse({ ...options, rendered, status: 404 });
    }
    return textResponse(404, "not found");
  })();
}

export function errorResponse(
  options: PageResponseOptions & {
    fallbackText: string;
    hasError: boolean;
    renderer: PageRenderer;
  },
): Promise<Response> | Response {
  if (!options.hasError) {
    return textResponse(500, options.fallbackText);
  }
  return (async (): Promise<Response> => {
    try {
      const rendered = await options.renderer.renderRoute("/500", "/500", {}, options.config);
      if ("page" in rendered) {
        return documentResponse({ ...options, rendered, status: 500 });
      }
    } catch {
      return textResponse(500, options.fallbackText);
    }
    return textResponse(500, options.fallbackText);
  })();
}

export function outcomeToResponse(
  options: PageResponseOptions & {
    outcome: RuntimeRenderResult;
    hasNotfound: boolean;
    renderer: PageRenderer;
  },
): Promise<Response | null> | Response | null {
  const { config, loaderSrc, outcome } = options;
  if ("stream" in outcome) {
    return streamDocumentResponse(outcome.stream, {
      lang: config.lang,
      loaderSrc,
      navigation: config.clientNavigation === true,
      transformTail: options.transformHtml,
    });
  }
  if ("page" in outcome) {
    return documentResponse({ ...options, rendered: outcome, status: 200 });
  }
  if ("redirect" in outcome) {
    return new Response(null, {
      headers: {
        "cache-control": "private, no-store",
        location: outcome.redirect.url,
        "x-content-type-options": "nosniff",
      },
      status: outcome.redirect.status,
    });
  }
  if ("notfound" in outcome) {
    return notFoundResponse(options);
  }
  return null;
}

export async function applyMiddleware(
  middleware: Middleware | null,
  request: Request,
  run: () => Promise<Response>,
): Promise<Response> {
  if (middleware === null) {
    return run();
  }
  const answered: unknown = await middleware(request, run);
  if (!(answered instanceof Response)) {
    throw new TypeError("middleware must return a Response");
  }
  return answered;
}
