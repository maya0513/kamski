import type { ReadonlyCtx } from "./routing/load.ts";
import { escapeXml } from "./escape.ts";
import { localizePath, type ResolvedI18nConfig } from "@kamski-js/i18n";

export interface FeedOutput {
  path: string;
  xml: string;
}

export interface FeedContext<Ctx = unknown, Locale extends string = string> {
  ctx: ReadonlyCtx<Ctx>;
  locale: Locale;
}

export interface FeedItem {
  title: string;
  link: string;
  description?: string;
  date?: Date | string;
  guid?: string;
}

export interface FeedDeclaration {
  path: string;
  title: string;
  link: string;
  description?: string;
  language?: string;
}

export interface FeedDefinition<Ctx = unknown, Locale extends string = string> {
  declaration: FeedDeclaration;
  items(context: FeedContext<Ctx, Locale>): Promise<FeedItem[]> | FeedItem[];
}

function parseAbsoluteUrl(field: string, value: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new Error(`feed ${field} must be an absolute URL such as "https://example.com/feed"`);
  }
}

function assertAbsoluteUrl(field: string, value: string): void {
  if (typeof value !== "string") {
    throw new TypeError(`feed ${field} must be an absolute URL such as "https://example.com/feed"`);
  }
  const url = parseAbsoluteUrl(field, value);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`feed ${field} must be an http(s) URL such as "https://example.com/feed"`);
  }
}

export function defineFeed<Ctx = unknown, Locale extends string = string>(
  declaration: FeedDeclaration,
  items: (context: FeedContext<Ctx, Locale>) => Promise<FeedItem[]> | FeedItem[],
): FeedDefinition<Ctx, Locale> {
  if (typeof declaration.path !== "string") {
    throw new TypeError(
      `feed path must be an absolute path ending in .xml: ${String(declaration.path)}`,
    );
  }
  if (!declaration.path.startsWith("/") || !declaration.path.endsWith(".xml")) {
    throw new Error(`feed path must be an absolute path ending in .xml: ${declaration.path}`);
  }
  if (declaration.path.includes("..") || declaration.path.includes("\\")) {
    throw new Error(`feed path must not contain ".." or backslashes: ${declaration.path}`);
  }
  if (typeof declaration.title !== "string") {
    throw new TypeError("feed title must not be empty");
  }
  if (declaration.title.length === 0) {
    throw new Error("feed title must not be empty");
  }
  assertAbsoluteUrl("link", declaration.link);
  return { declaration, items };
}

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
    throw new TypeError(`feed file ${file} must default-export the result of defineFeed()`);
  }
  const declaration: unknown = value.declaration,
    items: unknown = value.items;
  if (!isFeedDeclaration(declaration) || !isFeedItems(items)) {
    throw new TypeError(`feed file ${file} must default-export the result of defineFeed()`);
  }
  return defineFeed(declaration, items);
}

function formatPubDate(date: Date): string {
  return date.toUTCString();
}

function itemLines(declaration: FeedDeclaration, item: FeedItem): string[] {
  const resolved = new URL(item.link, declaration.link);
  if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
    throw new Error(`feed item ${JSON.stringify(item.title)} link must be an http(s) URL`);
  }
  const link = resolved.href,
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
      throw new TypeError(`feed item ${JSON.stringify(item.title)} date must be a valid date`);
    }
    lines.push(`      <pubDate>${formatPubDate(date)}</pubDate>`);
  }
  lines.push("    </item>");
  return lines;
}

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

export async function renderFeed(
  definition: FeedDefinition,
  context: FeedContext,
  i18n?: ResolvedI18nConfig,
): Promise<FeedOutput> {
  const items = await definition.items(context);
  if (!Array.isArray(items)) {
    throw new TypeError(`feed items for ${definition.declaration.path} must return an array`);
  }
  if (i18n === undefined) {
    return { path: definition.declaration.path, xml: renderFeedXml(definition.declaration, items) };
  }
  const link = new URL(definition.declaration.link);
  link.pathname = localizePath(link.pathname, context.locale, i18n);
  const declaration: FeedDeclaration = {
    ...definition.declaration,
    language: context.locale,
    link: link.href,
  };
  return {
    path: localizePath(definition.declaration.path, context.locale, i18n),
    xml: renderFeedXml(declaration, items),
  };
}
