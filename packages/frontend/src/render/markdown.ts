import { marked } from "marked";
import { h, type ComponentType } from "preact";
import { notFound } from "../routing/load.ts";
import { assertPageMeta, type PageMeta, type RouteModule } from "../routing/manifest.ts";

export interface Frontmatter {
  data: Record<string, unknown>;
  body: string;
}

const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/u;
const NUMBER_PATTERN = /^-?\d+(?:\.\d+)?$/u;

export function parseFrontmatter(source: string, file?: string): Frontmatter {
  if (source !== "---" && !source.startsWith("---\n")) {
    return { data: {}, body: source };
  }
  const close = source.indexOf("\n---\n", 3);
  const closeAtEnd = close === -1 && source.endsWith("\n---") ? source.length - 4 : -1;
  const boundary = close === -1 ? closeAtEnd : close;
  if (boundary === -1) {
    throw frontmatterError(file, 1, "frontmatter is not closed by ---");
  }
  const data = parseBlock(source.slice(4, boundary).split("\n"), file, 2);
  return { data, body: close === -1 ? "" : source.slice(close + 5) };
}

function parseBlock(
  lines: string[],
  file: string | undefined,
  firstLine: number,
): Record<string, unknown> {
  const parseEntryAt = (i: number, raw: string): ParsedEntry => {
    const lineNo = firstLine + i;
    const { key, rest } = splitKey(raw, file, lineNo);
    if (rest !== "") {
      return { key, value: parseScalar(rest, file, lineNo), lineNo, next: i + 1 };
    }
    const nested: string[] = [];
    let j = i + 1;
    let next = lines[j];
    while (next !== undefined) {
      if (next.trim() === "") {
        const following = lines.slice(j + 1).find((candidate) => candidate.trim() !== "");
        if (following === undefined || !following.startsWith("  ") || following.startsWith("   ")) {
          break;
        }
        nested.push("");
        j += 1;
      } else if (!next.startsWith("  ") || next.startsWith("   ")) {
        break;
      } else {
        nested.push(next.slice(2));
        j += 1;
      }
      next = lines[j];
    }
    const content = nested
      .map((nestedRaw, offset) => ({ raw: nestedRaw, lineNo: lineNo + 1 + offset }))
      .filter((entry) => entry.raw.trim() !== "");
    const [firstContent, ...restContent] = content;
    if (firstContent === undefined) {
      throw frontmatterError(file, lineNo, `key "${key}" has no value`);
    }
    return { key, value: parseNested(firstContent, restContent, file), lineNo, next: j };
  };
  const data: Record<string, unknown> = {};
  let skipUntil = 0;
  for (const [i, raw] of lines.entries()) {
    if (i >= skipUntil && raw.trim() !== "") {
      if (raw.startsWith(" ") || raw.startsWith("\t")) {
        throw frontmatterError(file, firstLine + i, "unexpected indentation");
      }
      const entry = parseEntryAt(i, raw);
      if (entry.key in data) {
        throw frontmatterError(file, entry.lineNo, `duplicate key "${entry.key}"`);
      }
      data[entry.key] = entry.value;
      skipUntil = entry.next;
    }
  }
  return data;
}

interface ParsedEntry {
  key: string;
  value: unknown;
  lineNo: number;
  next: number;
}

interface NestedLine {
  raw: string;
  lineNo: number;
}

function parseNested(
  firstContent: NestedLine,
  restContent: NestedLine[],
  file: string | undefined,
): Record<string, unknown> | unknown[] {
  const lines = [firstContent, ...restContent];
  if (firstContent.raw === "-" || firstContent.raw.startsWith("- ")) {
    const items: unknown[] = [];
    for (const { raw, lineNo } of lines) {
      if (raw !== "-" && !raw.startsWith("- ")) {
        throw frontmatterError(file, lineNo, "frontmatter lists hold one scalar per line");
      }
      const token = raw === "-" ? "" : raw.slice(2).trim();
      if (token === "") {
        throw frontmatterError(file, lineNo, "frontmatter list item has no value");
      }
      items.push(parseScalar(token, file, lineNo));
    }
    return items;
  }
  const map: Record<string, unknown> = {};
  for (const { raw, lineNo } of lines) {
    const { key, rest } = splitKey(raw, file, lineNo);
    if (key in map) {
      throw frontmatterError(file, lineNo, `duplicate key "${key}"`);
    }
    if (rest === "") {
      throw frontmatterError(file, lineNo, "frontmatter maps nest at most one level");
    }
    map[key] = parseScalar(rest, file, lineNo);
  }
  return map;
}

function splitKey(
  raw: string,
  file: string | undefined,
  lineNo: number,
): { key: string; rest: string } {
  const colon = raw.indexOf(":");
  const key = colon === -1 ? "" : raw.slice(0, colon);
  if (!KEY_PATTERN.test(key)) {
    throw frontmatterError(file, lineNo, `expected "key: value", got "${raw}"`);
  }
  const after = raw.slice(colon + 1);
  if (after !== "" && !after.startsWith(" ")) {
    throw frontmatterError(file, lineNo, `expected a space after ":" in "${raw}"`);
  }
  return { key, rest: after.trim() };
}

function parseScalar(token: string, file: string | undefined, lineNo: number): unknown {
  if (token.startsWith('"')) {
    return parseJsonString(token, file, lineNo);
  }
  if (token.startsWith("'")) {
    if (token.length < 2 || !token.endsWith("'")) {
      throw frontmatterError(file, lineNo, `invalid single-quoted string: ${token}`);
    }
    return token.slice(1, -1).replaceAll("''", "'");
  }
  if (token === "true") {
    return true;
  }
  if (token === "false") {
    return false;
  }
  if (token === "null" || token === "~") {
    return null;
  }
  if (NUMBER_PATTERN.test(token)) {
    return Number(token);
  }
  if (token.startsWith("[") || token.startsWith("{")) {
    throw frontmatterError(file, lineNo, "lists and inline maps are not supported in frontmatter");
  }
  return token;
}

function parseJsonString(token: string, file: string | undefined, lineNo: number): string {
  const attempt = (): unknown => {
    try {
      return JSON.parse(token);
    } catch {
      return undefined;
    }
  };
  const parsed = attempt();
  if (typeof parsed !== "string") {
    throw frontmatterError(file, lineNo, `invalid double-quoted string: ${token}`);
  }
  return parsed;
}

function frontmatterError(file: string | undefined, line: number, message: string): Error {
  const where = file === undefined ? `line ${line}` : `${file} line ${line}`;
  return new Error(`frontmatter: ${message} (${where})`);
}

const UNSAFE_HTML =
  /<(?:script|style|iframe|object|embed|form|base|meta|link|input|button)\b|\son\w+\s*=|\s(?:href|src|action)\s*=\s*(?:"\s*(?:javascript|data|vbscript):|'\s*(?:javascript|data|vbscript):)/iu;

const RENDER_CACHE_MAX_ENTRIES = 512;
const RENDER_CACHE_MAX_CHARS = 4_194_304;

const renderCache = new Map<string, string>();
let renderCacheChars = 0;

export function markdownRenderCacheSize(): number {
  return renderCache.size;
}

export function clearMarkdownRenderCache(): void {
  renderCache.clear();
  renderCacheChars = 0;
}

function cacheRendered(body: string, html: string): void {
  const chars = body.length + html.length;
  if (chars > RENDER_CACHE_MAX_CHARS) {
    return;
  }
  renderCache.set(body, html);
  renderCacheChars += chars;
  while (renderCache.size > RENDER_CACHE_MAX_ENTRIES || renderCacheChars > RENDER_CACHE_MAX_CHARS) {
    const oldest = renderCache.entries().next().value as [string, string];
    renderCache.delete(oldest[0]);
    renderCacheChars -= oldest[0].length + oldest[1].length;
  }
}

export function renderMarkdown(body: string): string {
  const cached = renderCache.get(body);
  if (cached !== undefined) {
    renderCache.delete(body);
    renderCache.set(body, cached);
    return cached;
  }
  const parsed = marked.parse(body, { async: false });
  const html = UNSAFE_HTML.test(parsed) ? sanitizeMarkdownHtml(parsed) : parsed;
  cacheRendered(body, html);
  return html;
}

function sanitizeMarkdownHtml(html: string): string {
  return html
    .replaceAll(
      /<(?<tag>script|style|iframe|object|embed|form|base|meta|link)\b[^>]*>[\s\S]*?<\/\k<tag>\s*>/giu,
      "",
    )
    .replaceAll(
      /<(?:script|style|iframe|object|embed|form|base|meta|link|input|button)\b[^>]*\/?>/giu,
      "",
    )
    .replaceAll(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/giu, "")
    .replaceAll(
      /\s(?:href|src|action)\s*=\s*(?:"\s*(?:javascript|data|vbscript):[^"]*"|'\s*(?:javascript|data|vbscript):[^']*')/giu,
      "",
    );
}

export interface MarkdownRouteModule extends RouteModule {
  title?: string;
  meta?: PageMeta;
  data: Record<string, unknown>;
}

export function markdownRoute(source: string, file?: string): MarkdownRouteModule {
  const { data, body } = parseFrontmatter(source, file);
  const html = renderMarkdown(body);
  const MarkdownPage: ComponentType<Record<string, unknown>> = () =>
    h("div", { dangerouslySetInnerHTML: { __html: html } });
  const mod: MarkdownRouteModule = { data, default: MarkdownPage };
  if (data.title !== undefined) {
    if (typeof data.title !== "string") {
      throw new TypeError(`frontmatter: title must be a string (${whereOf(file)})`);
    }
    mod.title = data.title;
  }
  if (data.meta !== undefined) {
    mod.meta = assertPageMeta(data.meta, "frontmatter:", ` (${whereOf(file)})`);
  }
  if (data.prerender !== undefined || data.mode !== undefined) {
    throw new Error(
      `frontmatter: ${data.mode === undefined ? "prerender" : "mode"} is no longer supported; declare render instead (${whereOf(file)})`,
    );
  }
  if (data.render !== undefined) {
    if (data.render === "client") {
      throw new TypeError(
        `frontmatter: render "client" is not available for markdown pages; a markdown page renders at build time or on the server (${whereOf(file)})`,
      );
    }
    if (data.render !== "static" && data.render !== "server") {
      throw new TypeError(`frontmatter: render must be "static" or "server" (${whereOf(file)})`);
    }
    mod.render = data.render;
  }
  if (data.navigation !== undefined) {
    if (data.navigation !== "document" && data.navigation !== "swap") {
      throw new TypeError(
        data.navigation === "client"
          ? `frontmatter: navigation "client" is no longer supported: declare navigation "swap" instead (${whereOf(file)})`
          : `frontmatter: navigation must be "document" or "swap" for a markdown page (${whereOf(file)})`,
      );
    }
    mod.navigation = data.navigation;
  }
  return mod;
}

function whereOf(file: string | undefined): string {
  return file ?? "frontmatter";
}

export interface LocalizedMarkdownSource {
  locale: string;
  source: string;
  file: string;
}

export function localizedMarkdownRoute(
  sources: readonly LocalizedMarkdownSource[],
  options: { defaultLocale: string; missingContent: "notFound" | "fallback" },
): RouteModule {
  const byLocale = new Map<string, MarkdownRouteModule>();
  for (const entry of sources) {
    byLocale.set(entry.locale, markdownRoute(entry.source, entry.file));
  }
  const renders = new Set([...byLocale.values()].map((entry) => entry.render ?? "static"));
  if (renders.size > 1) {
    throw new Error(
      `localized markdown page ${sources.map((entry) => entry.file).join(", ")} declares different render values per locale: declare the same render in every locale file`,
    );
  }
  const navigations = new Set([...byLocale.values()].map((entry) => entry.navigation));
  if (navigations.size > 1) {
    throw new Error(
      `localized markdown page ${sources.map((entry) => entry.file).join(", ")} declares different navigation values per locale: declare the same navigation in every locale file`,
    );
  }
  const pick = (locale: unknown): MarkdownRouteModule | undefined =>
    (typeof locale === "string" ? byLocale.get(locale) : undefined) ??
    (options.missingContent === "fallback" ? byLocale.get(options.defaultLocale) : undefined);
  const [first] = sources;
  if (first === undefined) {
    throw new Error("localized markdown page declares no locale files");
  }
  const fallback: MarkdownRouteModule =
    byLocale.get(options.defaultLocale) ?? markdownRoute(first.source, first.file);
  const LocalizedMarkdownPage: ComponentType<Record<string, unknown>> = (props) => {
    const entry = pick(props.locale) ?? fallback;
    return h(entry.default, props);
  };
  const render: "static" | "server" = renders.has("server") ? "server" : "static";
  const mod: RouteModule = {
    data: fallback.data,
    default: LocalizedMarkdownPage,
    load: ({ locale }: { locale: string }) => (pick(locale) === undefined ? notFound() : {}),
    ...(fallback.navigation === undefined ? {} : { navigation: fallback.navigation }),
    render,
  };
  if ([...byLocale.values()].some((entry) => entry.title !== undefined)) {
    mod.title = (props): string => (pick(props.locale) ?? fallback).title ?? "";
  }
  if ([...byLocale.values()].some((entry) => entry.meta !== undefined)) {
    mod.meta = (props): PageMeta | undefined => (pick(props.locale) ?? fallback).meta;
  }
  return mod;
}
