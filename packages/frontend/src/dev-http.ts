/**
 * Dev サーバのリクエスト処理（dev.ts が起動と再ビルドを持つ）。
 *
 * 配信するもの：ページ（リクエスト時に描画。動的ルートは URL の
 * params で描き、load と prerender = false のページはランタイムと
 * 同じ規則で扱う）、バックエンドのエンドポイント（静的資産の後に
 * 判定し、一致しなければページへ進む）、public/ のファイル、
 * .kamski 配下にビルドしたクライアント資産。ビルドに失敗している
 * 間はページとエンドポイントへのリクエストにエラーを返し、最後に
 * 成功した状態では配信しない。ページには再読み込み用の SSE
 * クライアントを差し込む（dev のみ）。
 *
 * HMR（v0.6）：ページには Vite の HMR クライアントも差し込む。
 * island のモジュール（/assets/islands/<名前>.js）は組み込み Vite
 * dev サーバが prefresh 付きで変換したものを返し、Vite が扱うパス
 * （/@vite/client、/@fs/、/node_modules/ など）は Vite の
 * middleware に委譲する。変換できない場合は従来の静的資産に落とす。
 * loader も Vite のモジュールグラフから配信する（/@fs/ の生成
 * エントリ）。ビルド済み資産の loader を読むと、そのバンドル内の
 * preact と、Vite が配信する island 側の preact（依存の最適化側）
 * で実体が2つになり、@preact/signals のフックが描画側に繋がらず
 * ハイドレーションが壊れるためである。
 */
import { access, readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join } from "node:path";
import type { TransformResult, ViteDevServer } from "vite-plus";
import type { ServerEntryModule } from "./build.ts";
import { navigationSpread } from "./build-helpers.ts";
import type { DevContext, DevState } from "./dev.ts";
import { renderDocument } from "./render.ts";

const VITE_CLIENT_SCRIPT = '<script type="module" src="/@vite/client"></script>';
const RELOAD_PATH = "/__kamski/reload";
const RELOAD_SCRIPT = `<script>new EventSource("${RELOAD_PATH}").addEventListener("message", () => { location.reload(); });</script>`;

const MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".md": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
};

function sendText(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(body);
}

async function readFileOrNull(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch {
    return null;
  }
}

async function serveFile(res: ServerResponse, dir: string, rel: string): Promise<boolean> {
  // 引数 rel は URL の pathname 由来であり、正規化で `..` セグメントは到達しない。
  // 絶対パスでも join は dir の下に保つため、dir の外は読まれない。
  const target = join(dir, rel);
  const body = await readFileOrNull(target);
  if (body === null) {
    return false;
  }
  res.writeHead(200, {
    "content-type": MIME_TYPES[extname(target)] ?? "application/octet-stream",
  });
  res.end(body);
  return true;
}

type Rendered = Extract<Awaited<ReturnType<ServerEntryModule["renderRoute"]>>, { page: unknown }>;
type RenderOutcome = Awaited<ReturnType<ServerEntryModule["renderRoute"]>>;

function sendPage(args: {
  res: ServerResponse;
  status: number;
  state: DevState;
  rendered: Rendered;
  loaderSrc: string;
}): void {
  const { res, state, rendered } = args,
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
  res.writeHead(args.status, { "content-type": "text/html; charset=utf-8" });
  res.end(html.replace("</body>", `${VITE_CLIENT_SCRIPT}${RELOAD_SCRIPT}</body>`));
}

async function sendNotfound(
  state: DevState,
  res: ServerResponse,
  loaderSrc: string,
): Promise<void> {
  if (!state.hasNotfound) {
    sendText(res, 404, "not found");
    return;
  }
  const rendered = await state.module.renderRoute("/404", "/404", {}, state.config);
  if (!("page" in rendered)) {
    sendText(res, 404, "not found");
    return;
  }
  sendPage({ loaderSrc, res, state, rendered, status: 404 });
}

/**
 * 描画結果を応答に変える。応答を送ったら true、{ skipped: true }
 * （prerender = false のページ）で何も送らなければ false を返す。
 * load の redirect は Location ヘッダで返し、notFound は 404
 * ページに倒す（ランタイムと同じ規則）。
 */
async function sendRenderOutcome(args: {
  state: DevState;
  res: ServerResponse;
  loaderSrc: string;
  outcome: RenderOutcome;
}): Promise<boolean> {
  const { state, res, loaderSrc, outcome } = args;
  if ("page" in outcome) {
    sendPage({ loaderSrc, rendered: outcome, res, state, status: 200 });
    return true;
  }
  if ("redirect" in outcome) {
    res.writeHead(outcome.redirect.status, { location: outcome.redirect.url });
    res.end();
    return true;
  }
  if ("notfound" in outcome) {
    await sendNotfound(state, res, loaderSrc);
    return true;
  }
  return false;
}

/** Node のリクエストを fetch 形に変える（server.ts の変換と同じ規則）。 */
async function toFetchRequest(req: IncomingMessage, url: URL): Promise<Request> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      headers.set(name, value.join(", "));
    } else {
      // Node の headers の値は string | string[] | undefined だが、
      // 実在するヘッダの値は undefined にならない。
      headers.set(name, value as string);
    }
  }
  // Node の http サーバが受けたリクエストでは method は常に設定される。
  const method = req.method as string;
  if (method === "GET" || method === "HEAD") {
    return new Request(url, { headers, method });
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return new Request(url, { body: Buffer.concat(chunks), headers, method });
}

/** Fetch 形の応答を Node の応答へ書き写す（server.ts と同じ規則）。 */
async function sendFetchResponse(
  req: IncomingMessage,
  res: ServerResponse,
  response: Response,
): Promise<void> {
  const headers: Record<string, string> = {};
  for (const [name, value] of response.headers) {
    headers[name] = value;
  }
  if (req.method === "HEAD" || response.body === null) {
    res.writeHead(response.status, headers);
    res.end();
    return;
  }
  // 最初のチャンクまではヘッダを送らない（server.ts と同じ規則）。以後はストリームのまま流す。
  const reader = response.body.getReader();
  const first = await reader.read();
  res.writeHead(response.status, headers);
  if (!first.done) {
    res.write(first.value);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      res.write(value);
    }
  }
  res.end();
}

/**
 * Vite の middleware に処理を委ねる。Vite が応答を終えたら true、
 * 対象外で next が呼ばれたら false を返す。
 */
async function delegateToVite(
  ctx: DevContext,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  // Listen 前に必ず代入される（dev.ts の起動順序）。
  const vite = ctx.vite as ViteDevServer;
  const wasHandled = await new Promise<boolean>((resolvePromise) => {
    let settled = false;
    const done = (handled: boolean): void => {
      if (!settled) {
        settled = true;
        resolvePromise(handled);
      }
    };
    res.on("finish", () => {
      done(true);
    });
    vite.middlewares(req, res, () => {
      done(false);
    });
  });
  return wasHandled;
}

/**
 * Island のエントリを Vite に変換させて返す（HMR 有効な形）。
 * 変換できなければ false を返し、従来の静的資産の配信に落とす。
 */
async function serveIslandModule(
  ctx: DevContext,
  pathname: string,
  res: ServerResponse,
): Promise<boolean> {
  const vite = ctx.vite as ViteDevServer,
    name = pathname.slice("/assets/islands/".length, -".js".length),
    entry = join(ctx.workDir, `entry-island-${name}.tsx`);
  // Vite は .kamski/ を監視対象外にしているため、island が削除されて
  // 生成エントリが消えてもモジュールグラフには変換結果が残り続ける。
  // 実ファイルの有無を正とし、無い・変換できない island は従来の
  // 静的資産の配信に落とす。
  try {
    await access(entry);
    const transformed = await vite.transformRequest(`/@fs/${entry}`);
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
    res.end((transformed as TransformResult).code);
    return true;
  } catch {
    return false;
  }
}

async function handlePage(args: {
  state: DevState;
  pattern: string;
  params: Record<string, string>;
  pathname: string;
  url: URL;
  req: IncomingMessage;
  res: ServerResponse;
  loaderSrc: string;
}): Promise<void> {
  const { state, pathname, req, url, res, loaderSrc } = args;
  const outcome = await state.module.renderRoute(args.pattern, pathname, args.params, state.config);
  if (await sendRenderOutcome({ loaderSrc, outcome, res, state })) {
    return;
  }
  // Prerender = false のページはリクエスト（と load）で描く。
  const runtimeOutcome = await state.module.renderRuntimeRoute(
    args.pattern,
    pathname,
    args.params,
    await toFetchRequest(req, url),
    state.config,
  );
  if (!(await sendRenderOutcome({ loaderSrc, outcome: runtimeOutcome, res, state }))) {
    await sendNotfound(state, res, loaderSrc);
  }
}

async function handleRequest(
  ctx: DevContext,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  // サーバのリクエストでは url は常に設定される（型だけが undefined を許す）。
  const url = new URL(req.url as string, "http://localhost");
  let { pathname } = url;
  if (pathname.length > 1 && pathname.endsWith("/")) {
    pathname = pathname.slice(0, -1);
  }
  if (pathname === RELOAD_PATH) {
    if (req.method !== "GET") {
      sendText(res, 404, "not found");
      return;
    }
    res.writeHead(200, { "cache-control": "no-cache", "content-type": "text/event-stream" });
    res.write(": connected\n\n");
    ctx.clients.add(res);
    req.on("close", () => {
      ctx.clients.delete(res);
    });
    return;
  }
  if (
    (pathname.startsWith("/@") ||
      pathname.startsWith("/node_modules/") ||
      pathname.startsWith("/.kamski/") ||
      pathname.startsWith(`/${ctx.config.islandsDir}/`)) &&
    (await delegateToVite(ctx, req, res))
  ) {
    return;
  }
  if (
    pathname.startsWith("/assets/islands/") &&
    pathname.endsWith(".js") &&
    (await serveIslandModule(ctx, pathname, res))
  ) {
    return;
  }
  if (pathname.startsWith("/assets/")) {
    if (!(await serveFile(res, ctx.assetsDir, pathname.slice("/assets/".length)))) {
      sendText(res, 404, "not found");
    }
    return;
  }
  if (await serveFile(res, join(ctx.root, ctx.config.publicDir), pathname.slice(1))) {
    return;
  }
  if ("error" in ctx.status) {
    sendText(res, 500, `kamski dev: build failed: ${ctx.status.error}`);
    return;
  }
  const { state } = ctx.status;
  // Loader は Vite のモジュールグラフから配信する（ファイル冒頭の注記）。
  const loaderSrc = `/@fs/${join(ctx.workDir, "entry-client.tsx")}`;
  // エンドポイントはページより先に判定し、一致しなければページへ
  // 進む（_middleware は適用されない）。
  const backendResponse = await state.module.executeBackend(await toFetchRequest(req, url));
  if (backendResponse !== null) {
    await sendFetchResponse(req, res, backendResponse);
    return;
  }
  const pageMatch = state.pages.match(pathname);
  if (pageMatch !== null) {
    await handlePage({
      loaderSrc,
      params: pageMatch.params,
      pathname,
      pattern: pageMatch.pattern,
      req,
      res,
      state,
      url,
    });
    return;
  }
  await sendNotfound(state, res, loaderSrc);
}

async function sendError(ctx: DevContext, res: ServerResponse, error: unknown): Promise<void> {
  // _500 ページがあればそれを描き、無ければ（あるいは描画自体が
  // 失敗したら）テキストの 500 に倒す（ランタイムと同じ規則）。
  const state = "state" in ctx.status ? ctx.status.state : null;
  if (state?.hasError === true) {
    try {
      const rendered = await state.module.renderRoute("/500", "/500", {}, state.config);
      if ("page" in rendered) {
        sendPage({ loaderSrc: "/assets/client.js", res, state, rendered, status: 500 });
        return;
      }
    } catch {
      // _500 の描画失敗はテキスト応答に倒す。
    }
  }
  sendText(res, 500, error instanceof Error ? error.message : String(error));
}

export function createRequestHandler(ctx: DevContext) {
  // リクエスト処理のエラーはここで一括して 500 にする。
  return (req: IncomingMessage, res: ServerResponse): void => {
    handleRequest(ctx, req, res).catch(async (error: unknown) => {
      // 応答ヘッダ送信後の処理はメモリ上のデータだけで同期的に throw しないため、
      // ここに来る時点でヘッダは常に未送信である。
      await sendError(ctx, res, error);
    });
  };
}
