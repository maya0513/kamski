export interface RouteDefinition {
  pattern: string;
  file: string;
  kind: "page";
  markdown?: boolean;
  markdownFiles?: Record<string, string>;
}

export interface MarkdownLocaleOptions {
  locales: readonly string[];
  defaultLocale: string;
}

export const PAGE_EXTENSIONS = [".tsx", ".ts", ".jsx", ".js"];

export function patternFor(relPath: string, layout: boolean): string {
  let noExt = relPath;
  for (const ext of [...PAGE_EXTENSIONS, ".md"]) {
    if (noExt.endsWith(ext)) {
      noExt = noExt.slice(0, -ext.length);
      break;
    }
  }
  const segments = noExt.split("/").filter((seg) => seg.length > 0);
  if (layout) {
    segments.pop();
  }
  if (segments.at(-1) === "index") {
    segments.pop();
  }
  return `/${segments.join("/")}`;
}

function markdownLocaleOf(
  file: string,
  i18n: MarkdownLocaleOptions | undefined,
): { locale: string; pattern: string } | null {
  if (i18n === undefined || !file.endsWith(".md")) {
    return null;
  }
  const stem = file.slice(0, -".md".length),
    dot = stem.lastIndexOf("."),
    slash = stem.lastIndexOf("/");
  if (dot <= slash + 1) {
    return null;
  }
  const suffix = stem.slice(dot + 1),
    locale = i18n.locales.find((entry) => entry.toLowerCase() === suffix.toLowerCase());
  if (locale === undefined) {
    return null;
  }
  return { locale, pattern: patternFor(`${stem.slice(0, dot)}.md`, false) };
}

interface PageAddition {
  routes: RouteDefinition[];
  seenPatterns: Map<string, string>;
  file: string;
  classifiedPattern: string;
  i18n: MarkdownLocaleOptions | undefined;
}

function mergeLocalized(
  addition: PageAddition & { defaultLocale: string },
  existingRoute: RouteDefinition,
  locale: string,
): void {
  const { file, defaultLocale } = addition;
  if (
    existingRoute.markdownFiles?.[locale] !== undefined ||
    (existingRoute.markdownFiles === undefined && locale === defaultLocale)
  ) {
    throw new Error(
      `duplicate route pattern ${existingRoute.pattern}: ${existingRoute.file} and ${file}`,
    );
  }
  existingRoute.markdownFiles = {
    ...(existingRoute.markdownFiles ?? { [defaultLocale]: existingRoute.file }),
    [locale]: file,
  };
  if (locale === defaultLocale) {
    existingRoute.file = file;
  }
}

export function addPageRoute(addition: PageAddition): void {
  const { routes, seenPatterns, file, classifiedPattern, i18n } = addition,
    markdown = file.endsWith(".md"),
    localized = markdown ? markdownLocaleOf(file, i18n) : null,
    pattern = localized?.pattern ?? classifiedPattern;
  if (markdown && pattern.includes("[")) {
    throw new Error(`markdown routes cannot be dynamic: ${file} (${pattern})`);
  }
  const existingRoute = routes.find((route) => route.pattern === pattern);
  if (existingRoute !== undefined && markdown && existingRoute.markdown === true) {
    if (i18n === undefined) {
      throw new Error(`duplicate route pattern ${pattern}: ${existingRoute.file} and ${file}`);
    }
    const locale = localized?.locale ?? i18n.defaultLocale;
    mergeLocalized({ ...addition, defaultLocale: i18n.defaultLocale }, existingRoute, locale);
    return;
  }
  const existing = seenPatterns.get(pattern);
  if (existing !== undefined) {
    throw new Error(`duplicate route pattern ${pattern}: ${existing} and ${file}`);
  }
  seenPatterns.set(pattern, file);
  if (markdown) {
    routes.push({
      file,
      kind: "page",
      markdown: true,
      pattern,
      ...(localized === null ? {} : { markdownFiles: { [localized.locale]: file } }),
    });
  } else {
    routes.push({ file, kind: "page", pattern });
  }
}
