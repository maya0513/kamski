import type { ServerResponse } from "node:http";
import type { ServerEntryModule } from "../build/build.ts";
import { navigationSpread } from "../routing/navigation.ts";
import type { DevState } from "./dev.ts";
import { renderDocument } from "../render/render.ts";
import { streamDocumentResponse } from "../render/stream-document.ts";

const VITE_CLIENT_SCRIPT = '<script type="module" src="/@vite/client"></script>';
export const RELOAD_PATH = "/__kamski/reload";
const RELOAD_SCRIPT = `<script>new EventSource("${RELOAD_PATH}").addEventListener("message", () => { location.reload(); });</script>`;

type Rendered = Extract<Awaited<ReturnType<ServerEntryModule["renderRoute"]>>, { page: unknown }>;
type RenderOutcome = Awaited<ReturnType<ServerEntryModule["renderRoute"]>>;

const HTML_HEADERS = { "content-type": "text/html; charset=utf-8" } as const;

function pageHtml(args: { state: DevState; rendered: Rendered; loaderSrc: string }): string {
  const { state, rendered } = args,
    html = renderDocument({
      lang: state.config.lang,
      loaderSrc: args.loaderSrc,
      page: rendered.page,
      title: rendered.title,
      ...(rendered.meta === undefined ? {} : { meta: rendered.meta }),
      ...navigationSpread({
        islandCount: rendered.page.islands.length,
        loaderSrc: args.loaderSrc,
        navigation: state.config.clientNavigation === true,
      }),
    });
  return html.replace("</body>", `${VITE_CLIENT_SCRIPT}${RELOAD_SCRIPT}</body>`);
}

export function sendPage(args: {
  res: ServerResponse;
  status: number;
  state: DevState;
  rendered: Rendered;
  loaderSrc: string;
}): void {
  args.res.writeHead(args.status, HTML_HEADERS);
  args.res.end(pageHtml(args));
}

export async function notFoundResponse(state: DevState, loaderSrc: string): Promise<Response> {
  if (state.hasNotfound) {
    const rendered = await state.module.renderRoute("/404", "/404", {}, state.config);
    if ("page" in rendered) {
      return new Response(pageHtml({ loaderSrc, rendered, state }), {
        headers: HTML_HEADERS,
        status: 404,
      });
    }
  }
  return new Response("not found", {
    headers: { "content-type": "text/plain; charset=utf-8" },
    status: 404,
  });
}

export async function applyMiddleware(
  state: DevState,
  request: Request,
  run: () => Promise<Response>,
): Promise<Response> {
  const { middleware } = state.module;
  if (middleware === null) {
    return run();
  }
  const answered: unknown = await middleware(request, run);
  if (!(answered instanceof Response)) {
    throw new TypeError("middleware must return a Response");
  }
  return answered;
}

export async function outcomeToResponse(args: {
  state: DevState;
  loaderSrc: string;
  outcome: RenderOutcome;
}): Promise<Response | null> {
  const { state, loaderSrc, outcome } = args;
  if ("stream" in outcome) {
    const response = await streamDocumentResponse(outcome.stream, {
      lang: state.config.lang,
      loaderSrc,
      navigation: state.config.clientNavigation === true,
      transformTail: (tail) =>
        tail.replace("</body>", `${VITE_CLIENT_SCRIPT}${RELOAD_SCRIPT}</body>`),
    });
    return response;
  }
  if ("page" in outcome) {
    return new Response(pageHtml({ loaderSrc, rendered: outcome, state }), {
      headers: HTML_HEADERS,
      status: 200,
    });
  }
  if ("redirect" in outcome) {
    return new Response(null, {
      headers: { location: outcome.redirect.url },
      status: outcome.redirect.status,
    });
  }
  if ("notfound" in outcome) {
    return notFoundResponse(state, loaderSrc);
  }
  return null;
}
