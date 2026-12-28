import { escapeXml, firstCodePoint } from "../escape.ts";
import type { PageMeta } from "../routing/page-meta.ts";

export function ogImagePath(pathname: string): string {
  const segments = pathname.split("/").filter((segment) => segment !== "");
  if (segments.length === 0) {
    return "/og.png";
  }
  return `/og/${segments.map((segment) => encodeURIComponent(segment)).join("/")}.png`;
}

export function ogImagePagePath(pathname: string): string | null {
  if (pathname === "/og.png") {
    return "/";
  }
  if (!pathname.startsWith("/og/") || !pathname.endsWith(".png")) {
    return null;
  }
  const inner = pathname.slice("/og/".length, -".png".length);
  if (inner === "" || inner.split("/").some((segment) => segment === "")) {
    return null;
  }
  try {
    return `/${inner
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/")}`;
  } catch {
    return null;
  }
}

export interface OgImageOptions {
  description?: string | undefined;
  site?: string | undefined;
  title: string;
}

export function resolveOgImageOptions(
  title: string,
  meta: PageMeta | undefined,
  site: string | undefined,
): OgImageOptions | undefined {
  if (meta?.ogImage === undefined || meta.image !== undefined) {
    return undefined;
  }
  const declared = meta.ogImage === true ? {} : meta.ogImage;
  return {
    description: declared.description ?? meta.description,
    site,
    title: declared.title ?? title,
  };
}

function charWidth(char: string): number {
  const code = firstCodePoint(char);
  return code >= 4352 &&
    (code <= 4447 ||
      code === 9001 ||
      code === 9002 ||
      (code >= 11_904 && code <= 42_191) ||
      (code >= 44_032 && code <= 55_203) ||
      (code >= 63_744 && code <= 64_255) ||
      (code >= 65_072 && code <= 65_135) ||
      (code >= 65_280 && code <= 65_376) ||
      (code >= 65_504 && code <= 65_510) ||
      code >= 127_744)
    ? 2
    : 1;
}

function textWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    width += charWidth(char);
  }
  return width;
}

function wrapText(text: string, maxWidth: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = "";
  const pushWord = (word: string): void => {
    for (const char of word) {
      if (line !== "" && textWidth(line) + charWidth(char) > maxWidth) {
        lines.push(line);
        line = "";
      }
      line += char;
    }
  };
  for (const word of text.split(/\s+/u).filter((part) => part !== "")) {
    if (line === "") {
      pushWord(word);
    } else if (textWidth(line) + 1 + textWidth(word) <= maxWidth) {
      line += ` ${word}`;
    } else {
      lines.push(line);
      line = "";
      pushWord(word);
    }
  }
  if (line !== "") {
    lines.push(line);
  }
  return (lines.length === 0 ? [""] : lines).slice(0, maxLines);
}

export function renderOgImageSvg(options: {
  description?: string | undefined;
  site?: string | undefined;
  title: string;
}): string {
  const titleLines = wrapText(options.title, 28, 3),
    descriptionLines =
      options.description === undefined ? [] : wrapText(options.description, 52, 2),
    siteLine =
      options.site === undefined
        ? undefined
        : options.site.replace(/^https?:\/\//u, "").replace(/\/$/u, "");
  const parts = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">',
    '<rect width="1200" height="630" fill="#ffffff"/>',
  ];
  for (const [index, line] of titleLines.entries()) {
    parts.push(
      `<text x="80" y="${180 + index * 96}" font-family="sans-serif" font-size="72" font-weight="700" fill="#111111">${escapeXml(line)}</text>`,
    );
  }
  for (const [index, line] of descriptionLines.entries()) {
    parts.push(
      `<text x="80" y="${180 + titleLines.length * 96 + 40 + index * 48}" font-family="sans-serif" font-size="36" fill="#444_444">${escapeXml(line)}</text>`,
    );
  }
  if (siteLine !== undefined) {
    parts.push(
      `<text x="80" y="550" font-family="sans-serif" font-size="32" fill="#666_666">${escapeXml(siteLine)}</text>`,
    );
  }
  parts.push("</svg>");
  return parts.join("\n");
}
