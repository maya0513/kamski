import { alternateHrefs } from "@kamski-js/i18n";
import type { KamskiConfig } from "../config.ts";
import { firstPathSegment } from "../escape.ts";
import { renderDocument, type DocumentOptions } from "../render/render.ts";
import { streamDocumentResponse } from "../render/stream-document.ts";
import { contentSecurityPolicy, generateCspNonce } from "./csp.ts";
import { pageInputIssuesResponse } from "./page-input.ts";
import type { RenderedResult, RouteRenderer, RuntimeResult } from "./runtime-result.ts";
import { htmlHeaders, redirectHeaders, textHeaders } from "./security-headers.ts";

export type { RenderedResult, RouteRenderer, RuntimeResult } from "./runtime-result.ts";

export interface PageResponseOptions {
  config: KamskiConfig;
  dev?: boolean | undefined;
  loaderSrc: string;
  pathname?: string | undefined;
  stylesheets?: readonly string[] | undefined;
  transformHtml?: ((html: string, nonce: string | undefined) => string) | undefined;
}

export function errorFallbackText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function textResponse(body: string, status: number): Response;
export function textResponse(status: number, body: string): Response;
export function textResponse(...args: unknown[]): Response {
  const [first, second] = args,
    body = typeof first === "string" ? first : String(second),
    status = typeof first === "number" ? first : Number(second);
  return new Response(body, { headers: textHeaders(), status });
}

function nonceFor(config: KamskiConfig, declared?: string): string | undefined {
  if (config.csp === false) {
    return undefined;
  }
  return declared ?? generateCspNonce();
}

function navigationSrcFor(
  options: PageResponseOptions,
  navigation: string | undefined,
  clientPage: boolean,
): string | undefined {
  if (clientPage) {
    return undefined;
  }
  const effective = navigation ?? (options.config.swapNavigation === true ? "swap" : "document");
  return effective === "swap" ? options.loaderSrc : undefined;
}

function documentOptions(args: {
  nonce: string | undefined;
  options: PageResponseOptions;
  pathname: string | undefined;
  result: RenderedResult;
}): DocumentOptions {
  const { nonce, options, pathname, result } = args;
  const { alternates, defaultAlternateHref } = alternateHrefs(
    result.alternates,
    options.config.site,
    options.config.i18n?.defaultLocale ?? options.config.lang,
  );
  return {
    alternates,
    clientEnv: result.clientEnv,
    clientPage: result.clientPage === true,
    defaultAlternateHref,
    lang: result.locale ?? options.config.lang,
    loaderSrc: options.loaderSrc,
    meta: result.meta,
    navigationSrc: navigationSrcFor(options, result.navigation, result.clientPage === true),
    page: result.page,
    pathname,
    pwa: options.config.pwa,
    scriptNonce: nonce,
    site: options.config.site,
    stylesheets: options.stylesheets,
    title: result.title,
  };
}

function renderedResponse(args: {
  options: PageResponseOptions;
  pathname: string | undefined;
  result: RenderedResult;
  status: number;
}): Response {
  const { options, pathname, result, status } = args,
    nonce = nonceFor(options.config),
    policy = contentSecurityPolicy(options.config.csp, nonce, { dev: options.dev }),
    html = renderDocument(documentOptions({ nonce, options, pathname, result }));
  return new Response(options.transformHtml?.(html, nonce) ?? html, {
    headers: htmlHeaders(policy),
    status,
  });
}

async function streamResponse(
  options: PageResponseOptions,
  outcome: Extract<RuntimeResult, { stream: unknown }>,
): Promise<Response> {
  const { stream } = outcome,
    nonce = nonceFor(options.config, stream.nonce),
    policy = contentSecurityPolicy(options.config.csp, nonce, { dev: options.dev }),
    { alternates, defaultAlternateHref } = alternateHrefs(
      stream.alternates,
      options.config.site,
      options.config.i18n?.defaultLocale ?? options.config.lang,
    ),
    navigation =
      stream.navigation ?? (options.config.swapNavigation === true ? "swap" : "document");
  const response = await streamDocumentResponse(stream, {
    alternates,
    csp: policy,
    defaultAlternateHref,
    lang: stream.locale ?? options.config.lang,
    loaderSrc: options.loaderSrc,
    navigation,
    pathname: options.pathname,
    pwa: options.config.pwa,
    scriptNonce: nonce,
    site: options.config.site,
    stylesheets: options.stylesheets,
    transformTail: options.transformHtml,
  });
  return response;
}

function localizedErrorPath(
  config: KamskiConfig,
  pathname: string | undefined,
  page: string,
): string {
  if (config.i18n === undefined || pathname === undefined) {
    return page;
  }
  const first = firstPathSegment(pathname);
  if (
    config.i18n.locales.includes(first) &&
    (first !== config.i18n.defaultLocale || config.i18n.prefixDefaultLocale)
  ) {
    return `/${first}${page}`;
  }
  return page;
}

export interface PageResponseState {
  config: KamskiConfig;
  hasError: boolean;
  hasNotfound: boolean;
  module: RouteRenderer;
  stylesheets?: readonly string[] | undefined;
}

function stateOptions(
  state: PageResponseState,
  loaderSrc: string,
  pathname: string | undefined,
): PageResponseOptions & { hasError: boolean; hasNotfound: boolean; renderer: RouteRenderer } {
  return {
    config: state.config,
    hasError: state.hasError,
    hasNotfound: state.hasNotfound,
    loaderSrc,
    pathname,
    renderer: state.module,
    stylesheets: state.stylesheets,
  };
}

export async function notFoundResponse(
  optionsOrState:
    | (PageResponseOptions & { hasNotfound: boolean; renderer: RouteRenderer })
    | PageResponseState,
  loaderSrc?: string,
  pathname?: string,
): Promise<Response> {
  const options =
    "config" in optionsOrState && "renderer" in optionsOrState
      ? optionsOrState
      : stateOptions(optionsOrState, loaderSrc ?? "", pathname);
  if (options.hasNotfound) {
    const errorPath = localizedErrorPath(options.config, options.pathname, "/404"),
      outcome = await options.renderer.renderRoute("/404", errorPath);
    if ("page" in outcome) {
      return renderedResponse({ options, pathname: errorPath, result: outcome, status: 404 });
    }
  }
  return textResponse("not found", 404);
}

export async function errorResponse(
  input:
    | (PageResponseOptions & {
        fallbackText: string;
        hasError: boolean;
        renderer: RouteRenderer;
      })
    | {
        accept: string | null;
        error: unknown;
        loaderSrc: string;
        pathname: string;
        state: PageResponseState;
      },
): Promise<Response> {
  const options =
    "state" in input
      ? {
          ...stateOptions(input.state, input.loaderSrc, input.pathname),
          fallbackText: errorFallbackText(input.error),
        }
      : input;
  if (
    "state" in input &&
    input.accept !== null &&
    !input.accept.includes("text/html") &&
    !input.accept.includes("*/*")
  ) {
    return textResponse(options.fallbackText, 500);
  }
  if (options.hasError) {
    try {
      const outcome = await options.renderer.renderRoute("/500", "/500");
      if ("page" in outcome) {
        return renderedResponse({ options, pathname: "/500", result: outcome, status: 500 });
      }
    } catch {
      return textResponse(options.fallbackText, 500);
    }
  }
  return textResponse(options.fallbackText, 500);
}

export async function outcomeToResponse(
  input:
    | (PageResponseOptions & {
        hasNotfound: boolean;
        outcome: RuntimeResult;
        renderer: RouteRenderer;
      })
    | {
        loaderSrc: string;
        outcome: RuntimeResult;
        pathname: string;
        state: PageResponseState;
      },
): Promise<Response | null> {
  const options =
      "state" in input
        ? { ...stateOptions(input.state, input.loaderSrc, input.pathname), outcome: input.outcome }
        : input,
    { outcome } = options;
  if ("redirect" in outcome) {
    return new Response(null, {
      headers: redirectHeaders(outcome.redirect.url),
      status: outcome.redirect.status,
    });
  }
  if ("invalid" in outcome) {
    return pageInputIssuesResponse(outcome.invalid.issues);
  }
  if ("notfound" in outcome) {
    const response = await notFoundResponse(options);
    return response;
  }
  if ("stream" in outcome) {
    const response = await streamResponse(options, outcome);
    return response;
  }
  if ("page" in outcome) {
    return renderedResponse({ options, pathname: options.pathname, result: outcome, status: 200 });
  }
  return null;
}
