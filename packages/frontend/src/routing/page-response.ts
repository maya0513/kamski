import type { KamskiConfig } from "../config.ts";
import { renderDocument } from "../render/render.ts";
import { streamDocumentResponse } from "../render/stream-document.ts";
import type { Middleware } from "./middleware.ts";
import { effectiveNavigation, navigationSpread, type NavigationKind } from "./navigation.ts";
import { contentSecurityPolicy, generateCspNonce } from "./csp.ts";
import { htmlHeaders, redirectHeaders, textHeaders } from "./security-headers.ts";
import type { RuntimeRendered, RuntimeRenderResult } from "./runtime-result.ts";
import { alternateHrefs, localizePath, splitLocalePath } from "../i18n/config.ts";

export interface PageResponseOptions {
  config: KamskiConfig;
  dev?: boolean | undefined;
  loaderSrc: string;
  transformHtml?: ((html: string, nonce: string | undefined) => string) | undefined;
  pathname?: string | undefined;
}

function responseNonce(config: KamskiConfig): string | undefined {
  return config.csp === false ? undefined : generateCspNonce();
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
  return new Response(body, { headers: textHeaders(), status });
}

function navigationOf(
  config: KamskiConfig,
  declared: NavigationKind | undefined,
  clientPage?: boolean,
): NavigationKind {
  return (
    declared ??
    effectiveNavigation(
      clientPage === true ? "client" : "static",
      undefined,
      config.clientNavigation,
    )
  );
}

function documentResponse(
  options: PageResponseOptions & { status: number; rendered: RuntimeRendered },
): Response {
  const { config, loaderSrc, rendered } = options,
    nonce = responseNonce(config),
    html = renderDocument({
      ...alternateHrefs(rendered.alternates, config.site, config.i18n?.defaultLocale),
      lang: rendered.locale ?? config.lang,
      loaderSrc,
      meta: rendered.meta,
      scriptNonce: nonce,
      clientPage: rendered.clientPage,
      ...navigationSpread({
        clientPage: rendered.clientPage,
        islandCount: rendered.page.islands.length,
        loaderSrc,
        navigation: navigationOf(config, rendered.navigation, rendered.clientPage),
      }),
      page: rendered.page,
      title: rendered.title,
    });
  return new Response(
    options.transformHtml === undefined ? html : options.transformHtml(html, nonce),
    {
      headers: htmlHeaders(contentSecurityPolicy(config.csp, nonce, { dev: options.dev })),
      status: options.status,
    },
  );
}

function errorPagePathname(options: PageResponseOptions, pattern: string): string {
  if (options.config.i18n === undefined || options.pathname === undefined) {
    return pattern;
  }
  const split = splitLocalePath(options.pathname, options.config.i18n);
  return split === null ? pattern : localizePath(pattern, split.locale, options.config.i18n);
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
    const rendered = await options.renderer.renderRoute(
      "/404",
      errorPagePathname(options, "/404"),
      {},
      options.config,
    );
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
      const rendered = await options.renderer.renderRoute(
        "/500",
        errorPagePathname(options, "/500"),
        {},
        options.config,
      );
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
    const nonce = outcome.stream.nonce ?? responseNonce(config);
    return streamDocumentResponse(outcome.stream, {
      ...alternateHrefs(outcome.stream.alternates, config.site, config.i18n?.defaultLocale),
      csp: contentSecurityPolicy(config.csp, nonce, { dev: options.dev }),
      lang: outcome.stream.locale ?? config.lang,
      loaderSrc,
      navigation: navigationOf(config, outcome.stream.navigation),
      scriptNonce: nonce,
      transformTail: options.transformHtml,
    });
  }
  if ("page" in outcome) {
    return documentResponse({ ...options, rendered: outcome, status: 200 });
  }
  if ("redirect" in outcome) {
    return new Response(null, {
      headers: redirectHeaders(outcome.redirect.url),
      status: outcome.redirect.status,
    });
  }
  if ("notfound" in outcome) {
    return notFoundResponse(options);
  }
  return null;
}

export async function applyMiddleware(
  middleware: Middleware,
  request: Request,
  run: () => Promise<Response>,
): Promise<Response> {
  const state: { pending?: Promise<Response> } = {};
  const next = async (): Promise<Response> => {
    state.pending ??= (async (): Promise<Response> => {
      const response = await run();
      return new Response(response.body, response);
    })();
    const response = await state.pending;
    return response;
  };
  const answered: unknown = await middleware(request, next);
  if (!(answered instanceof Response)) {
    throw new TypeError("middleware must return a Response");
  }
  return answered;
}
