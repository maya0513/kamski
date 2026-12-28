import { lastPathSegment } from "../escape.ts";

export interface RouteDefinition {
  file: string;
  kind: "page";
  markdown?: true;
  markdownFiles?: Record<string, string>;
  pattern: string;
}

export interface ManifestI18n {
  defaultLocale: string;
  locales: readonly string[];
}

export function patternFor(file: string, _markdown: boolean): string {
  const withoutExtension = file.replace(/\.(?:md|tsx|ts|jsx|js)$/u, "");
  const segments = withoutExtension.split("/").filter((segment) => segment !== "");
  if (segments.at(-1) === "index") {
    segments.pop();
  }
  return segments.length === 0 ? "/" : `/${segments.join("/")}`;
}

function markdownLocale(
  file: string,
  classifiedPattern: string,
  i18n: ManifestI18n | undefined,
): { locale: string; pattern: string } | null {
  if (i18n === undefined || !file.endsWith(".md")) {
    return null;
  }
  const base = file.slice(0, -3),
    lastSegment = lastPathSegment(base),
    dot = lastSegment.lastIndexOf(".");
  if (dot <= 0) {
    return null;
  }
  const suffix = lastSegment.slice(dot + 1);
  if (!i18n.locales.includes(suffix)) {
    return null;
  }
  let pattern = classifiedPattern.slice(0, classifiedPattern.length - suffix.length - 1);
  if (pattern === "/index") {
    pattern = "/";
  } else if (pattern.endsWith("/index")) {
    pattern = pattern.slice(0, -"/index".length);
  }
  return { locale: suffix, pattern: pattern === "" ? "/" : pattern };
}

interface AddPageArgs {
  classifiedPattern: string;
  file: string;
  i18n: ManifestI18n | undefined;
  routes: RouteDefinition[];
  seenPatterns: Map<string, string>;
}

function mergeLocalizedMarkdown(args: {
  existing: RouteDefinition;
  file: string;
  i18n: ManifestI18n;
  localized: { locale: string; pattern: string } | null;
  pattern: string;
  seenPatterns: Map<string, string>;
}): void {
  const { existing, file, i18n, localized, pattern, seenPatterns } = args,
    locale = localized?.locale ?? i18n.defaultLocale;
  if (existing.markdownFiles !== undefined) {
    if (Object.hasOwn(existing.markdownFiles, locale)) {
      throw new Error(
        `duplicate route pattern ${pattern}: ${seenPatterns.get(pattern)} and ${file}`,
      );
    }
    existing.markdownFiles[locale] = file;
    if (locale === i18n.defaultLocale) {
      existing.file = file;
    }
    return;
  }
  if (localized === null || localized.locale === i18n.defaultLocale) {
    throw new Error(`duplicate route pattern ${pattern}: ${seenPatterns.get(pattern)} and ${file}`);
  }
  existing.markdownFiles = {
    [i18n.defaultLocale]: existing.file,
    [localized.locale]: file,
  };
}

export function addPageRoute(args: AddPageArgs): void {
  const { classifiedPattern, file, i18n, routes, seenPatterns } = args,
    markdown = file.endsWith(".md");
  if (markdown && classifiedPattern.includes("[")) {
    throw new Error(`markdown routes cannot be dynamic: ${file}`);
  }
  const localized = markdown ? markdownLocale(file, classifiedPattern, i18n) : null,
    pattern = localized?.pattern ?? classifiedPattern,
    existing = routes.find((route) => route.pattern === pattern);
  if (markdown && i18n !== undefined && existing?.markdown === true) {
    mergeLocalizedMarkdown({ existing, file, i18n, localized, pattern, seenPatterns });
    return;
  }
  if (seenPatterns.has(pattern)) {
    throw new Error(`duplicate route pattern ${pattern}: ${seenPatterns.get(pattern)} and ${file}`);
  }
  seenPatterns.set(pattern, file);
  const route: RouteDefinition = { file, kind: "page", pattern };
  if (markdown) {
    route.markdown = true;
    if (localized !== null && i18n !== undefined) {
      route.markdownFiles = { [localized.locale]: file };
    }
  }
  routes.push(route);
}
