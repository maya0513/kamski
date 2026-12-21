import {
  applyMiddleware as applyMiddlewareShared,
  errorFallbackText,
  errorResponse as errorResponseShared,
  notFoundResponse as notFoundResponseShared,
  outcomeToResponse as outcomeToResponseShared,
  type PageResponseOptions,
} from "@kamski-js/frontend/internal/dev";
import type { ServerEntryModule } from "@kamski-js/frontend/internal/build";

import type { DevState } from "./dev-context.ts";
import { devErrorInfo, devErrorResponse } from "./dev-error.ts";

export const RELOAD_PATH = "/__kamski/reload";

const OVERLAY_SCRIPT =
  "const show=(m)=>{let el=document.getElementById('kamski-dev-overlay');" +
  "if(!el){el=document.createElement('div');el.id='kamski-dev-overlay';" +
  "el.setAttribute('role','alert');" +
  "el.style.cssText='position:fixed;inset:auto 1rem 1rem 1rem;z-index:2147483647;background:#fff;color:#1a1a1a;border:2px solid #b00020;padding:1rem;font-family:system-ui,sans-serif;white-space:pre-wrap;max-height:50vh;overflow:auto';" +
  "const b=document.createElement('button');b.textContent='Dismiss';" +
  "b.addEventListener('click',()=>el.remove());el.append(b,document.createElement('pre'));" +
  "document.body.append(el);}el.querySelector('pre').textContent=m;};" +
  "addEventListener('error',(e)=>show(String(e.error?.stack??e.message)));" +
  "addEventListener('unhandledrejection',(e)=>show(String(e.reason?.stack??e.reason)));";

function devScripts(nonce: string | undefined): string {
  const attr = nonce === undefined ? "" : ` nonce="${nonce}"`;
  return (
    `<script type="module" src="/@vite/client"${attr}></script>` +
    `<script${attr}>new EventSource("${RELOAD_PATH}").addEventListener("message", () => { location.reload(); });${OVERLAY_SCRIPT}</script>`
  );
}

type RenderOutcome = Awaited<ReturnType<ServerEntryModule["renderRoute"]>>;

function devPageOptions(
  state: DevState,
  loaderSrc: string,
  pathname?: string,
): PageResponseOptions {
  return {
    config: state.config,
    pathname,
    dev: true,
    loaderSrc,
    stylesheets: state.stylesheets,
    transformHtml: (html: string, nonce: string | undefined): string =>
      html.replace("</body>", `${devScripts(nonce)}</body>`),
  };
}

export async function notFoundResponse(
  state: DevState,
  loaderSrc: string,
  pathname?: string,
): Promise<Response> {
  const response = await notFoundResponseShared({
    ...devPageOptions(state, loaderSrc, pathname),
    hasNotfound: state.hasNotfound,
    renderer: state.buildModule,
  });
  return response;
}

export async function applyMiddleware(
  state: DevState,
  request: Request,
  run: () => Promise<Response>,
): Promise<Response> {
  if (state.module.middleware === null) {
    return run();
  }
  const response = await applyMiddlewareShared(state.module.middleware, request, run);
  return response;
}

export async function outcomeToResponse(args: {
  state: DevState;
  loaderSrc: string;
  outcome: RenderOutcome;
  pathname?: string;
}): Promise<Response | null> {
  const response = await outcomeToResponseShared({
    ...devPageOptions(args.state, args.loaderSrc, args.pathname),
    hasNotfound: args.state.hasNotfound,
    outcome: args.outcome,
    renderer: args.state.buildModule,
  });
  return response;
}

export async function errorResponse(args: {
  state: DevState;
  loaderSrc: string;
  error: unknown;
  pathname?: string;
  accept?: string | null | undefined;
}): Promise<Response> {
  if (!args.state.hasError) {
    return devErrorResponse(devErrorInfo("Page error", args.error, args.pathname), args.accept);
  }
  const response = await errorResponseShared({
    ...devPageOptions(args.state, args.loaderSrc, args.pathname),
    fallbackText: errorFallbackText(args.error),
    hasError: args.state.hasError,
    renderer: args.state.buildModule,
  });
  if (response.headers.get("content-type")?.startsWith("text/plain") === true) {
    return devErrorResponse(devErrorInfo("Page error", args.error, args.pathname), args.accept);
  }
  return response;
}
