/**
 * Dev サーバのページ描画の出口（dev-http.ts から分割）。
 *
 * 描画結果（ページ／ストリーム／redirect／notFound）を Response に
 * 変える。ページには Vite の HMR クライアントと再読み込み用の SSE
 * クライアントを差し込む（dev のみ）。ストリーミングの結果は、
 * 逐次表示より正しさを優先して読み切ってから返す。
 *
 * Response の形で返すのは、dev でも _middleware をランタイムと
 * 同じ規則でページ処理に適用するためである（dev-http.ts が
 * Request／Response の境界で受け渡す）。
 */
import type { ServerResponse } from "node:http";
import type { ServerEntryModule } from "../build/build.ts";
import { navigationSpread } from "../build/build-helpers.ts";
import type { DevState } from "./dev.ts";
import { renderDocument } from "../render/render.ts";
import { collectStreamResult } from "../render/stream.ts";

const VITE_CLIENT_SCRIPT = '<script type="module" src="/@vite/client"></script>';
export const RELOAD_PATH = "/__kamski/reload";
const RELOAD_SCRIPT = `<script>new EventSource("${RELOAD_PATH}").addEventListener("message", () => { location.reload(); });</script>`;

type Rendered = Extract<Awaited<ReturnType<ServerEntryModule["renderRoute"]>>, { page: unknown }>;
type RenderOutcome = Awaited<ReturnType<ServerEntryModule["renderRoute"]>>;

const HTML_HEADERS = { "content-type": "text/html; charset=utf-8" } as const;

/** ページの HTML を組み立てる（dev 専用のスクリプト差し込みを含む）。 */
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

/**
 * 404 の応答。_404 ページがあればそれを描き、無ければ（あるいは
 * 描画結果がページでなければ）テキストの 404 に倒す（ランタイムと
 * 同じ規則）。
 */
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

/** _middleware をページ処理に適用する（ランタイムと同じ規則：404 も包む）。 */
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

/**
 * 描画結果を Response に変える。{ skipped: true }（prerender =
 * false のページを renderRoute が返した場合）だけは null を返し、
 * 呼び出し側が renderRuntimeRoute へ進む。load の redirect は
 * Location ヘッダで返し、notFound は 404 ページに倒す（ランタイムと
 * 同じ規則）。
 */
export async function outcomeToResponse(args: {
  state: DevState;
  loaderSrc: string;
  outcome: RenderOutcome;
}): Promise<Response | null> {
  const { state, loaderSrc } = args;
  let { outcome } = args;
  if ("stream" in outcome) {
    // Dev は逐次表示より正しさを優先し、読み切ってから通常の
    // ページとして返す（差し替えスクリプトは本文に残る）。
    outcome = await collectStreamResult(outcome.stream);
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
