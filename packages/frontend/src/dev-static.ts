/**
 * Dev サーバの静的配信の部品（dev-http.ts から分割）。
 *
 * ビルド済み資産（/assets/ の予約域）、生成物（画像とフィード）、
 * public/ のファイルを Node の応答へ書く。候補の規則は通常の
 * ビルドの出力（dist）と同じであり、/assets/ は予約域として
 * public やページへ落とさない。
 */
import { readFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { extname, join } from "node:path";
import type { DevContext } from "./dev.ts";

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
  ".webp": "image/webp",
  ".xml": "application/xml; charset=utf-8",
};

export function sendText(res: ServerResponse, status: number, body: string): void {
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

/** 生成画像とフィードを配信する。どちらにも当たらなければ false。 */
async function serveGenerated(
  ctx: DevContext,
  pathname: string,
  res: ServerResponse,
): Promise<boolean> {
  // 生成画像は staging（.kamski/images）から配信する（ビルドの dist/images と同じパス規則）。
  if (
    pathname.startsWith("/images/") &&
    (await serveFile(res, join(ctx.workDir, "images"), pathname.slice("/images/".length)))
  ) {
    return true;
  }
  // フィードは生成物が正であり、public の同名ファイルより優先する
  // （ビルドが public の複写の後にフィードを書くのと同じ規則）。
  if ("state" in ctx.status) {
    const feedXml = ctx.status.state.feeds.get(pathname);
    if (feedXml !== undefined) {
      res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
      res.end(feedXml);
      return true;
    }
  }
  return false;
}

/**
 * /assets/ はビルド済み資産の予約域：当たらなければプレーンな
 * 404 で確定し、生成物・public・ページには落とさない。予約域の
 * パスなら（応答済みとして）true を返す。
 */
export async function serveAssets(
  ctx: DevContext,
  pathname: string,
  res: ServerResponse,
): Promise<boolean> {
  if (!pathname.startsWith("/assets/")) {
    return false;
  }
  if (!(await serveFile(res, ctx.assetsDir, pathname.slice("/assets/".length)))) {
    sendText(res, 404, "not found");
  }
  return true;
}

/** 生成物・public の配信。どちらにも当たらなければ false。 */
export async function serveGeneratedAndPublic(
  ctx: DevContext,
  pathname: string,
  res: ServerResponse,
): Promise<boolean> {
  if (await serveGenerated(ctx, pathname, res)) {
    return true;
  }
  return serveFile(res, join(ctx.root, ctx.config.publicDir), pathname.slice(1));
}
