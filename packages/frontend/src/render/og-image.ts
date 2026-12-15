function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function wrapText(text: string, width: number, maxLines: number): string[] {
  const words = text.split(/\s+/u).filter((word) => word !== "");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (line !== "" && line.length + word.length + 1 > width) {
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

export function ogImageDataUri(options: OgImageOptions): string {
  return `data:image/svg+xml,${encodeURIComponent(renderOgImageSvg(options))}`;
}
