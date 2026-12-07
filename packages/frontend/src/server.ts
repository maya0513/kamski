/**
 * Node アダプタ：ランタイムの核（runtime.ts の fetch ハンドラ）を
 * node:http に載せる薄い層。起動時に SSG ビルドを行い（dist と生成
 * エントリのバンドルを用意する）、静的成果物は dist から読む。
 * 環境依存はこのファイルに閉じ込め、核には持ち込まない。将来の
 * Cloudflare Workers アダプタは、核と生成エントリをそのまま使い、
 * 静的解決を Workers Assets に替えた別のアダプタとして足す。
 */
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildApp, loadAppConfig, scanFiles, type ServerEntryModule } from "./build.ts";
import { buildRouteManifest } from "./manifest.ts";
import { createRouter } from "./router.ts";
import { createRuntimeHandler, errorMessage, type StaticResolver } from "./runtime.ts";

export interface RuntimeServer {
  port: number;
  close(): Promise<void>;
}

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

async function readFileOrNull(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch {
    return null;
  }
}

interface StaticHit {
  body: Uint8Array<ArrayBuffer>;
  contentType: string;
}

function createStaticResolver(outDir: string): StaticResolver {
  // サーバ起動時にビルドされる dist は稼働中は変わらない。解決結果
  // （当たらなかったことも含む）を pathname ごとに覚え、リクエスト
  // ごとのファイル読み込み（候補最大3件の readFile）を避ける。
  const cache = new Map<string, StaticHit | null>();
  const probe = async (pathname: string): Promise<StaticHit | null> => {
    const rel = pathname === "/" ? "index.html" : pathname.slice(1),
      candidates = pathname === "/" ? [rel] : [rel, `${rel}.html`, join(rel, "index.html")],
      // Candidate は URL の pathname 由来であり、正規化で `..` は到達しない。
      bodies = await Promise.all(
        candidates.map(async (candidate) => {
          const body = await readFileOrNull(join(outDir, candidate));
          return body;
        }),
      ),
      hit = candidates.findIndex((_, index) => bodies[index] !== null);
    if (hit === -1) {
      return null;
    }
    const candidate = candidates[hit] as string;
    return {
      body: new Uint8Array(bodies[hit] as Buffer),
      contentType: MIME_TYPES[extname(candidate)] ?? "application/octet-stream",
    };
  };
  return async (pathname: string): Promise<Response | null> => {
    let hit = cache.get(pathname);
    if (hit === undefined) {
      hit = await probe(pathname);
      cache.set(pathname, hit);
    }
    if (hit === null) {
      return null;
    }
    return new Response(hit.body, {
      headers: { "content-type": hit.contentType },
      status: 200,
    });
  };
}

async function toRequest(req: IncomingMessage): Promise<Request> {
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
    return new Request(`http://localhost${req.url as string}`, { headers, method });
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return new Request(`http://localhost${req.url as string}`, {
    body: Buffer.concat(chunks),
    headers,
    method,
  });
}

async function writeResponse(
  req: IncomingMessage,
  res: ServerResponse,
  response: Response,
): Promise<void> {
  res.statusCode = response.status;
  for (const [name, value] of response.headers) {
    res.setHeader(name, value);
  }
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  if (response.body === null) {
    res.end();
    return;
  }
  // 最初のチャンクを読むまではヘッダを送らない。本体が即座に
  // 失敗した場合は、呼び出し側が 500 にできる契約を保つためで
  // ある。最初のチャンクが届いたらヘッダと一緒に書き、以後は
  // ストリームのまま流す（SSE のような長い応答を全読み込み
  // しないため）。
  const reader = response.body.getReader();
  const first = await reader.read();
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

export async function startServer(
  rootInput: string,
  options?: { port?: number },
): Promise<RuntimeServer> {
  const root = resolve(rootInput);
  await buildApp(root);
  const config = await loadAppConfig(root),
    manifest = buildRouteManifest(await scanFiles(join(root, config.routesDir))),
    bundleFile = join(root, ".kamski", "server", "entry-server.js"),
    entry = (await import(pathToFileURL(bundleFile).href)) as ServerEntryModule,
    handler = createRuntimeHandler(
      {
        config,
        entry,
        hasError: manifest.errorFile !== null,
        hasNotfound: manifest.notfoundFile !== null,
        hooks: entry.hooks,
        pages: createRouter(manifest.routes.map((r) => ({ pattern: r.pattern, value: r.pattern }))),
      },
      createStaticResolver(join(root, config.outDir)),
    );
  const http: Server = createServer((req, res) => {
    (async (): Promise<void> => {
      const request = await toRequest(req),
        response = await handler(request);
      await writeResponse(req, res, response);
    })().catch((error: unknown) => {
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end(errorMessage(error));
    });
  });
  await new Promise<void>((resolvePromise, rejectPromise) => {
    http.once("error", rejectPromise);
    http.listen(options?.port ?? 8080, "127.0.0.1", resolvePromise);
  });
  const address = http.address() as AddressInfo,
    { port } = address;
  return {
    close: async (): Promise<void> => {
      await new Promise<void>((resolvePromise) => {
        http.close(() => {
          resolvePromise();
        });
        http.closeIdleConnections();
      });
    },
    port,
  };
}
