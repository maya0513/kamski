import {
  errorResponse as frontendErrorResponse,
  notFoundResponse as frontendNotFoundResponse,
  outcomeToResponse as frontendOutcomeToResponse,
} from "@kamski-js/frontend/internal/dev";
type RuntimeResult = Record<string, unknown>;
import type { DevState } from "./dev-context.ts";
import { devErrorInfo, devErrorResponse, wantsHtml } from "./dev-error.ts";

export type { DevState } from "./dev-context.ts";

function devScripts(nonce: string | undefined): string {
  const nonceAttr = nonce === undefined ? "" : ` nonce="${nonce}"`;
  return `<script type="module" src="/@vite/client"${nonceAttr}></script><script${nonceAttr}>new EventSource('/__kamski/reload').onmessage=()=>location.reload()</script>`;
}

function injectDevScripts(html: string, nonce: string | undefined): string {
  const scripts = devScripts(nonce);
  return html.includes("</body>")
    ? html.replace("</body>", `${scripts}</body>`)
    : `${html}${scripts}`;
}

export async function outcomeToResponse(args: {
  loaderSrc: string;
  outcome: RuntimeResult;
  pathname?: string | undefined;
  state: DevState;
}): Promise<Response | null> {
  return frontendOutcomeToResponse({
    config: args.state.config,
    dev: true,
    hasNotfound: args.state.hasNotfound,
    loaderSrc: args.loaderSrc,
    outcome: args.outcome as never,
    pathname: args.pathname,
    renderer: args.state.module,
    stylesheets: args.state.stylesheets,
    transformHtml: injectDevScripts,
  });
}

export async function notFoundResponse(
  state: DevState,
  loaderSrc: string,
  pathname?: string,
): Promise<Response> {
  return frontendNotFoundResponse({
    config: state.config,
    dev: true,
    hasNotfound: state.hasNotfound,
    loaderSrc,
    pathname,
    renderer: state.module,
    stylesheets: state.stylesheets,
    transformHtml: injectDevScripts,
  });
}

export async function errorResponse(args: {
  accept?: string | null | undefined;
  error: unknown;
  loaderSrc: string;
  pathname: string;
  state: DevState;
}): Promise<Response> {
  if (args.state.hasError) {
    try {
      const response = await frontendErrorResponse({
        config: args.state.config,
        dev: true,
        fallbackText: args.error instanceof Error ? args.error.message : String(args.error),
        hasError: true,
        loaderSrc: args.loaderSrc,
        pathname: args.pathname,
        renderer: args.state.module,
        stylesheets: args.state.stylesheets,
        transformHtml: injectDevScripts,
      });
      const text = await response.clone().text();
      if (
        !text.includes("Page error") &&
        response.headers.get("content-type")?.includes("text/html") === true
      ) {
        return response;
      }
      if (response.headers.get("content-type")?.includes("text/html") === true) {
        return response;
      }
    } catch {
      return devErrorResponse(
        devErrorInfo("Page error", args.error, args.pathname),
        args.accept ?? undefined,
      );
    }
  }
  if (!wantsHtml(args.accept ?? undefined)) {
    return devErrorResponse(devErrorInfo("Page error", args.error, args.pathname), args.accept);
  }
  return devErrorResponse(devErrorInfo("Page error", args.error, args.pathname), args.accept);
}
