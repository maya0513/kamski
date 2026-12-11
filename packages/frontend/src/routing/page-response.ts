import type { KamskiConfig } from "../config.ts";
import { renderDocument } from "../render/render.ts";
import { streamDocumentResponse } from "../render/stream-document.ts";
import type { Middleware } from "./middleware.ts";
import { navigationSpread } from "./navigation.ts";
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
    headers: { "content-type": "text/plain; charset=utf-8" },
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
      page: rendered.page,
      title: rendered.title,
      ...(rendered.meta === undefined ? {} : { meta: rendered.meta }),
      ...navigationSpread({
        islandCount: rendered.page.islands.length,
        loaderSrc,
        navigation: config.clientNavigation === true,
      }),
    });
  return new Response(options.transformHtml === undefined ? html : options.transformHtml(html), {
    headers: { "content-type": "text/html; charset=utf-8" },
    status: options.status,
  });
}

export async function notFoundResponse(
  options: PageResponseOptions & {
    hasNotfound: boolean;
    renderer: PageRenderer;
  },
): Promise<Response> {
  if (options.hasNotfound) {
    const rendered = await options.renderer.renderRoute("/404", "/404", {}, options.config);
    if ("page" in rendered) {
      return documentResponse({ ...options, rendered, status: 404 });
    }
  }
  return textResponse(404, "not found");
}

export async function errorResponse(
  options: PageResponseOptions & {
    fallbackText: string;
    hasError: boolean;
    renderer: PageRenderer;
  },
): Promise<Response> {
  let page: Response | null = null;
  if (options.hasError) {
    try {
      const rendered = await options.renderer.renderRoute("/500", "/500", {}, options.config);
      if ("page" in rendered) {
        page = documentResponse({ ...options, rendered, status: 500 });
      }
    } catch {
      page = null;
    }
  }
  return page ?? textResponse(500, options.fallbackText);
}

export async function outcomeToResponse(
  options: PageResponseOptions & {
    outcome: RuntimeRenderResult;
    hasNotfound: boolean;
    renderer: PageRenderer;
  },
): Promise<Response | null> {
  const { config, loaderSrc, outcome } = options;
  if ("stream" in outcome) {
    const response = await streamDocumentResponse(outcome.stream, {
      lang: config.lang,
      loaderSrc,
      navigation: config.clientNavigation === true,
      ...(options.transformHtml === undefined ? {} : { transformTail: options.transformHtml }),
    });
    return response;
  }
  if ("page" in outcome) {
    return documentResponse({ ...options, rendered: outcome, status: 200 });
  }
  if ("redirect" in outcome) {
    return new Response(null, {
      headers: { location: outcome.redirect.url },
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
