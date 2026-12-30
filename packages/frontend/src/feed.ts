import type { ResolvedI18nConfig } from "@kamski-js/i18n";
import { isRecord } from "./config-helpers.ts";
import { escapeXml } from "./escape.ts";

export interface FeedDeclaration {
  description?: string | undefined;
  language?: string | undefined;
  link: string;
  path: string;
  title: string;
}

export interface FeedItem {
  date?: Date | string | undefined;
  description?: string | undefined;
  guid?: string | undefined;
  link: string;
  title: string;
}

export interface FeedContext<Ctx = unknown, Locale extends string = string> {
  ctx: Ctx;
  locale: Locale;
}

export type FeedItems<Ctx = unknown, Locale extends string = string> = (
  context: FeedContext<Ctx, Locale>,
) => FeedItem[] | Promise<FeedItem[]>;

export interface FeedDefinition<Ctx = unknown, Locale extends string = string> {
  declaration: FeedDeclaration;
  items: FeedItems<Ctx, Locale>;
}

export interface FeedOutput {
  path: string;
  xml: string;
}

function parseFeedLink(link: string): URL {
  try {
    return new URL(link);
  } catch {
    throw new Error('feed link must be an absolute URL such as "https://example.com/feed"');
  }
}

function validateDeclaration(declaration: FeedDeclaration): void {
  const { link, path, title } = declaration;
  if (typeof path !== "string") {
    throw new TypeError(`feed path must be an absolute path ending in .xml: ${String(path)}`);
  }
  if (path.includes("..") || path.includes("\\")) {
    throw new Error(`feed path must not contain ".." or backslashes: ${path}`);
  }
  if (!path.startsWith("/") || !path.endsWith(".xml") || path.includes("//")) {
    throw new Error(`feed path must be an absolute path ending in .xml: ${path}`);
  }
  if (typeof title !== "string" || title === "") {
    throw new TypeError("feed title must not be empty");
  }
  if (typeof link !== "string") {
    throw new TypeError('feed link must be an absolute URL such as "https://example.com/feed"');
  }
  const url = parseFeedLink(link);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error('feed link must be an http(s) URL such as "https://example.com/feed"');
  }
}

export function defineFeed<Ctx = unknown, Locale extends string = string>(
  declaration: FeedDeclaration,
  items: FeedItems<Ctx, Locale>,
): FeedDefinition<Ctx, Locale> {
  validateDeclaration(declaration);
  return { declaration, items };
}

function isFeedDeclaration(
  value: Record<string, unknown>,
): value is Record<string, unknown> & FeedDeclaration {
  return (
    typeof value.path === "string" &&
    typeof value.title === "string" &&
    typeof value.link === "string" &&
    (value.description === undefined || typeof value.description === "string") &&
    (value.language === undefined || typeof value.language === "string")
  );
}

function isFeedItems(value: unknown): value is FeedItems {
  return typeof value === "function";
}

function isFeedItemArray(value: unknown): value is FeedItem[] {
  return Array.isArray(value);
}

export function assertFeedDefinition(value: unknown, file: string): FeedDefinition {
  const fail = (): never => {
    throw new Error(`feed file ${file} must default-export the result of defineFeed()`);
  };
  if (!isRecord(value) || typeof value.items !== "function" || !isRecord(value.declaration)) {
    return fail();
  }
  const { declaration, items } = value;
  if (!isFeedDeclaration(declaration) || !isFeedItems(items)) {
    return fail();
  }
  return defineFeed(declaration, items);
}

function itemLink(declaration: FeedDeclaration, link: string): string {
  if (/^https?:\/\//u.test(link)) {
    return link;
  }
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/u.test(link)) {
    throw new Error(`feed item link must be an http(s) URL or a site path: ${link}`);
  }
  const { origin } = new URL(declaration.link);
  return link.startsWith("/") ? `${origin}${link}` : `${origin}/${link}`;
}

export function renderFeedXml(declaration: FeedDeclaration, items: readonly FeedItem[]): string {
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
    const link = itemLink(declaration, item.link);
    lines.push(
      "    <item>",
      `      <title>${escapeXml(item.title)}</title>`,
      `      <link>${escapeXml(link)}</link>`,
      item.guid === undefined
        ? `      <guid isPermaLink="true">${escapeXml(link)}</guid>`
        : `      <guid isPermaLink="false">${escapeXml(item.guid)}</guid>`,
    );
    if (item.description !== undefined) {
      lines.push(`      <description>${escapeXml(item.description)}</description>`);
    }
    if (item.date !== undefined) {
      const date = item.date instanceof Date ? item.date : new Date(item.date);
      if (Number.isNaN(date.getTime())) {
        throw new TypeError(`feed item "${item.title}" date must be a valid date`);
      }
      lines.push(`      <pubDate>${date.toUTCString()}</pubDate>`);
    }
    lines.push("    </item>");
  }
  lines.push("  </channel>", "</rss>", "");
  return lines.join("\n");
}

export async function renderFeed<Ctx, Locale extends string = string>(
  definition: FeedDefinition<Ctx, Locale>,
  context: FeedContext<Ctx, Locale>,
  i18n?: ResolvedI18nConfig,
): Promise<FeedOutput> {
  const items: unknown = await definition.items(context);
  if (!isFeedItemArray(items)) {
    throw new TypeError(`feed items for ${definition.declaration.path} must return an array`);
  }
  let { declaration } = definition,
    { path } = declaration;
  if (i18n !== undefined) {
    const prefix =
      context.locale === i18n.defaultLocale && !i18n.prefixDefaultLocale
        ? ""
        : `/${context.locale}`;
    path = `${prefix}${declaration.path}`;
    const url = new URL(declaration.link);
    url.pathname = `${prefix}${url.pathname === "/" ? "" : url.pathname}`;
    declaration = {
      ...declaration,
      language: context.locale,
      link: url.toString().replace(/\/$/u, ""),
    };
  }
  return { path, xml: renderFeedXml(declaration, items) };
}
