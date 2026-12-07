/**
 * RSS フィードの宣言：feeds/ 配下のファイルが feed() の宣言を
 * default export し、ビルドが宣言を発見して XML を出力する。
 *
 * 習った相手：バックエンドのエンドポイント宣言（endpoint()）と
 * ページの load。フィードも「宣言＋非同期の items 関数」という
 * 同じ形にし、データの出所は items 関数の1つだけにする。items は
 * load と同じく共有 ctx を受け取る。出力は RSS 2.0 で、ビルド時に
 * 静的ファイルとして書き出す（実行時に描く経路は作らない）。
 */

/** フィードの items 関数が受け取る文脈。load と同じ共有 ctx である。 */
export interface FeedContext<Ctx = unknown> {
  ctx: Ctx;
}

/** Items 関数が返すフィード項目1件。 */
export interface FeedItem {
  title: string;
  /** 項目の URL。相対パスならチャンネルの link から解決する。 */
  link: string;
  description?: string;
  /** 公開日時。Date か ISO 8601 文字列で受ける。 */
  date?: Date | string;
  /** Guid。無ければ解決済みの link をそのまま使う。 */
  guid?: string;
}

/** Feed() の宣言部。パスとチャンネルのメタ情報を持つ。 */
export interface FeedDeclaration {
  /** 出力パス（"/feed.xml" のような、.xml で終わる絶対パス）。 */
  path: string;
  title: string;
  /** チャンネルの URL（絶対 URL）。項目の相対 link の解決にも使う。 */
  link: string;
  description?: string;
  language?: string;
}

/**
 * フィード定義：宣言と items 関数の組。生成エントリが集める形。
 * Ctx は共有 ctx の型であり、付けなければ従来通り unknown
 * （生成エントリは FeedDefinition として扱う）。
 */
export interface FeedDefinition<Ctx = unknown> {
  declaration: FeedDeclaration;
  items(context: FeedContext<Ctx>): Promise<FeedItem[]> | FeedItem[];
}

function parseAbsoluteUrl(field: string, value: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new TypeError(`feed ${field} must be an absolute URL: ${value}`);
  }
}

function assertAbsoluteUrl(field: string, value: string): void {
  const url = parseAbsoluteUrl(field, value);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new TypeError(`feed ${field} must be an http(s) URL: ${value}`);
  }
}

/**
 * フィードを宣言する。宣言の不正は定義時に TypeError で落とす
 * （エンドポイント宣言が定義時に落とすのと同じ規則）。
 *
 * 共有 ctx の型は型引数で渡す：`feed<AppCtx>(宣言, items)` と
 * 書くか、items の引数を `FeedContext<AppCtx>` で注釈すると、
 * items の中では ctx がその型で見える（load と同じ書き味）。
 */
export function feed<Ctx = unknown>(
  declaration: FeedDeclaration,
  items: (context: FeedContext<Ctx>) => Promise<FeedItem[]> | FeedItem[],
): FeedDefinition<Ctx> {
  if (!declaration.path.startsWith("/") || !declaration.path.endsWith(".xml")) {
    throw new TypeError(`feed path must be an absolute path ending in .xml: ${declaration.path}`);
  }
  if (declaration.path.includes("..")) {
    throw new TypeError(`feed path must not contain "..": ${declaration.path}`);
  }
  if (declaration.title.length === 0) {
    throw new TypeError("feed title must not be empty");
  }
  assertAbsoluteUrl("link", declaration.link);
  return { declaration, items };
}

/**
 * 生成エントリが集めた値がフィード定義であることを確かめる。
 * feeds/ のファイルは default export が定義そのものであることが
 * 契約であり、違う形なら移行先ではなく契約違反として落とす。
 */
function isFeedDeclaration(value: unknown): value is FeedDeclaration {
  return (
    typeof value === "object" &&
    value !== null &&
    "path" in value &&
    typeof value.path === "string" &&
    "title" in value &&
    typeof value.title === "string" &&
    "link" in value &&
    typeof value.link === "string" &&
    (!("description" in value) ||
      value.description === undefined ||
      typeof value.description === "string") &&
    (!("language" in value) || value.language === undefined || typeof value.language === "string")
  );
}

function isFeedItems(value: unknown): value is FeedDefinition["items"] {
  return typeof value === "function";
}

export function assertFeedDefinition(value: unknown, file: string): FeedDefinition {
  if (
    typeof value !== "object" ||
    value === null ||
    !("declaration" in value) ||
    !("items" in value)
  ) {
    throw new Error(`feed file ${file} must default-export the result of feed()`);
  }
  const declaration: unknown = value.declaration,
    items: unknown = value.items;
  if (!isFeedDeclaration(declaration) || !isFeedItems(items)) {
    throw new Error(`feed file ${file} must default-export the result of feed()`);
  }
  return { declaration, items };
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Date を RSS の pubDate 形式（RFC 822）に整える。 */
function formatPubDate(date: Date): string {
  return date.toUTCString();
}

function itemLines(declaration: FeedDeclaration, item: FeedItem): string[] {
  const link = new URL(item.link, declaration.link).href,
    guid = item.guid ?? link,
    lines = [
      "    <item>",
      `      <title>${escapeXml(item.title)}</title>`,
      `      <link>${escapeXml(link)}</link>`,
      `      <guid isPermaLink="${item.guid === undefined ? "true" : "false"}">${escapeXml(guid)}</guid>`,
    ];
  if (item.description !== undefined) {
    lines.push(`      <description>${escapeXml(item.description)}</description>`);
  }
  if (item.date !== undefined) {
    const date = item.date instanceof Date ? item.date : new Date(item.date);
    if (Number.isNaN(date.getTime())) {
      throw new TypeError(`feed item date is not a valid date: ${String(item.date)}`);
    }
    lines.push(`      <pubDate>${formatPubDate(date)}</pubDate>`);
  }
  lines.push("    </item>");
  return lines;
}

/**
 * フィード定義と items の結果から RSS 2.0 の XML を組み立てる。
 * 項目の順序は items が返した順序のままにする（並べ替えはしない）。
 */
export function renderFeedXml(declaration: FeedDeclaration, items: FeedItem[]): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0">',
    "  <channel>",
    `    <title>${escapeXml(declaration.title)}</title>`,
    `    <link>${escapeXml(declaration.link)}</link>`,
    `    <description>${escapeXml(declaration.description ?? "")}</description>`,
  ];
  if (declaration.language !== undefined) {
    lines.push(`    <language>${escapeXml(declaration.language)}</language>`);
  }
  for (const item of items) {
    lines.push(...itemLines(declaration, item));
  }
  lines.push("  </channel>", "</rss>", "");
  return lines.join("\n");
}

/** フィード定義を実行し、出力パスと XML の組を返す（生成エントリ用）。 */
export async function renderFeed(
  definition: FeedDefinition,
  context: FeedContext,
): Promise<{ path: string; xml: string }> {
  const items = await definition.items(context);
  if (!Array.isArray(items)) {
    throw new TypeError(`feed items for ${definition.declaration.path} must return an array`);
  }
  return { path: definition.declaration.path, xml: renderFeedXml(definition.declaration, items) };
}
