import type { PageMeta } from "../routing/manifest.ts";

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const WIDE_CHAR =
  /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6\u{1F300}-\u{1F64F}\u{1F900}-\u{1F9FF}\u{20000}-\u{3FFFD}]/u;

function charWidth(char: string): number {
  return WIDE_CHAR.test(char) ? 2 : 1;
}

function textWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    width += charWidth(char);
  }
  return width;
}

function splitLongWord(word: string, width: number): string[] {
  const parts: string[] = [];
  let part = "",
    partWidth = 0;
  for (const char of word) {
    const w = charWidth(char);
    if (part !== "" && partWidth + w > width) {
      parts.push(part);
      part = char;
      partWidth = w;
    } else {
      part += char;
      partWidth += w;
    }
  }
  parts.push(part);
  return parts;
}

function wrapText(text: string, width: number, maxLines: number): string[] {
  const words = text
    .split(/\s+/u)
    .filter((word) => word !== "")
    .flatMap((word) => splitLongWord(word, width));
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (line !== "" && textWidth(line) + textWidth(word) + 1 > width) {
      lines.push(line);
      line = word;
    } else {
      line = line === "" ? word : `${line} ${word}`;
    }
    if (lines.length === maxLines) {
      break;
    }
  }
  if (line !== "" && lines.length < maxLines) {
    lines.push(line);
  }
  return lines.length === 0 ? [text.slice(0, width)] : lines;
}

export interface OgImageOptions {
  title: string;
  description?: string | undefined;
  site?: string | undefined;
}

export function renderOgImageSvg(options: OgImageOptions): string {
  const titleLines = wrapText(options.title, 28, 3);
  const descriptionLines =
    options.description === undefined ? [] : wrapText(options.description, 52, 2);
  const titleText = titleLines
    .map(
      (line, index) =>
        `<text x="80" y="${240 + index * 84}" font-family="sans-serif" font-size="72" font-weight="bold" fill="#111111">${escapeXml(line)}</text>`,
    )
    .join("\n");
  const descriptionText = descriptionLines
    .map(
      (line, index) =>
        `<text x="80" y="${240 + titleLines.length * 84 + 30 + index * 44}" font-family="sans-serif" font-size="36" fill="#444444">${escapeXml(line)}</text>`,
    )
    .join("\n");
  const siteText =
    options.site === undefined
      ? ""
      : `<text x="80" y="560" font-family="sans-serif" font-size="32" fill="#666666">${escapeXml(options.site.replace(/^https?:\/\//u, ""))}</text>`;
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">',
    '<rect width="1200" height="630" fill="#ffffff"/>',
    '<rect width="1200" height="16" fill="#111111"/>',
    titleText,
    descriptionText,
    siteText,
    "</svg>",
    "",
  ].join("\n");
}

export function ogImagePath(pathname: string): string {
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/u, "") : pathname;
  if (trimmed === "/" || trimmed === "") {
    return "/og.png";
  }
  const segments = trimmed
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment) => encodeURIComponent(segment));
  return `/og/${segments.join("/")}.png`;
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

export function resolveOgImageOptions(
  title: string,
  meta: PageMeta | undefined,
  site: string | undefined,
): OgImageOptions | undefined {
  if (meta?.ogImage === undefined || meta.image !== undefined) {
    return undefined;
  }
  return {
    description:
      meta.ogImage === true ? meta.description : (meta.ogImage.description ?? meta.description),
    site,
    title: meta.ogImage === true ? title : (meta.ogImage.title ?? title),
  };
}
