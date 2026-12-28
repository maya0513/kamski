export interface StaticHeaderRule {
  detach?: string[] | undefined;
  headers: [string, string][];
  pattern: string;
}

const BASE_HEADERS: Record<string, string> = {
  "referrer-policy": "same-origin",
  "x-content-type-options": "nosniff",
};

export function htmlHeaders(csp?: string): Record<string, string> {
  return {
    ...BASE_HEADERS,
    "cache-control": "private, no-store",
    "content-type": "text/html; charset=utf-8",
    "x-frame-options": "SAMEORIGIN",
    ...(csp === undefined ? {} : { "content-security-policy": csp }),
  };
}

export function textHeaders(): Record<string, string> {
  return {
    ...BASE_HEADERS,
    "cache-control": "private, no-store",
    "content-type": "text/plain; charset=utf-8",
  };
}

export function redirectHeaders(location: string): Record<string, string> {
  return {
    ...BASE_HEADERS,
    "cache-control": "private, no-store",
    location,
  };
}

export function assetCacheControl(pathname: string | undefined): string | undefined {
  if (pathname === undefined) {
    return undefined;
  }
  const path = pathname.replace(/^\//u, "");
  if (/^assets\/shared-[A-Za-z0-9_-]+\.js$/u.test(path)) {
    return "public, max-age=31536000, immutable";
  }
  if (/^assets\/.+\.js$/u.test(path)) {
    return "public, max-age=3600";
  }
  return undefined;
}

export function staticHeaders(
  contentType: string,
  csp?: string,
  pathname?: string,
): Record<string, string> {
  const headers: Record<string, string> = { ...BASE_HEADERS, "content-type": contentType };
  if (contentType.startsWith("text/html")) {
    headers["x-frame-options"] = "SAMEORIGIN";
    if (csp !== undefined) {
      headers["content-security-policy"] = csp;
    }
  } else if (contentType.startsWith("image/svg+xml")) {
    headers["content-security-policy"] = "sandbox";
  }
  const cacheControl = assetCacheControl(pathname);
  if (cacheControl !== undefined) {
    headers["cache-control"] = cacheControl;
  }
  return headers;
}

export function headersFileRules(csp?: string): StaticHeaderRule[] {
  return [
    {
      headers: [
        ["Referrer-Policy", "same-origin"],
        ["X-Content-Type-Options", "nosniff"],
      ],
      pattern: "/*",
    },
    {
      headers: [
        ["X-Frame-Options", "SAMEORIGIN"],
        ...(csp === undefined ? [] : [["Content-Security-Policy", csp] as [string, string]]),
      ],
      pattern: "/*.html",
    },
    {
      headers: [["Content-Security-Policy", "sandbox"]],
      pattern: "/*.svg",
    },
    {
      headers: [["Cache-Control", "public, max-age=3600"]],
      pattern: "/assets/*",
    },
    {
      headers: [["Cache-Control", "public, max-age=31536000, immutable"]],
      pattern: "/assets/shared-*.js",
    },
  ];
}

interface MutableHeaderRule {
  detach: string[];
  headers: [string, string][];
  pattern: string;
}

function addHeaderLine(current: MutableHeaderRule, trimmed: string): void {
  if (trimmed.startsWith("!")) {
    const name = trimmed.slice(1).trim();
    if (name !== "") {
      current.detach.push(name);
    }
    return;
  }
  const colon = trimmed.indexOf(":");
  if (colon > 0) {
    const name = trimmed.slice(0, colon).trim(),
      value = trimmed.slice(colon + 1).trim();
    current.headers.push([name, value]);
  }
}

export function parseHeadersFile(text: string): StaticHeaderRule[] {
  const rules: MutableHeaderRule[] = [];
  let current: MutableHeaderRule | null = null;
  for (const line of text.split("\n")) {
    if (line.trim() !== "" && !line.trimStart().startsWith("#")) {
      if (/^\s/u.test(line)) {
        if (current !== null) {
          addHeaderLine(current, line.trim());
        }
      } else {
        current = { detach: [], headers: [], pattern: line.trim() };
        rules.push(current);
      }
    }
  }
  return rules.filter((rule) => rule.headers.length > 0 || rule.detach.length > 0);
}

function matchSegment(segment: string, actual: string, captures: Record<string, string>): boolean {
  const placeholder = /^:(?<name>[A-Za-z][A-Za-z0-9_-]*)(?<suffix>.*)$/u.exec(segment);
  if (placeholder?.groups !== undefined) {
    const { name, suffix } = placeholder.groups as { name: string; suffix: string };
    if (suffix !== "" && !actual.endsWith(suffix)) {
      return false;
    }
    captures[name] = suffix === "" ? actual : actual.slice(0, -suffix.length);
    return true;
  }
  if (segment.includes("*")) {
    const [before, after] = segment.split("*") as [string, string];
    return actual.startsWith(before) && actual.endsWith(after);
  }
  return segment === actual;
}

function matchPattern(pattern: string, pathname: string): Record<string, string> | null {
  const patternSegments = pattern.split("/"),
    pathSegments = pathname.split("/"),
    captures: Record<string, string> = {};
  for (const [index, segment] of patternSegments.entries()) {
    if (segment === "*") {
      if (index === patternSegments.length - 1) {
        return captures;
      }
    } else {
      const actual = pathSegments[index];
      if (actual === undefined || !matchSegment(segment, actual, captures)) {
        return null;
      }
    }
  }
  return patternSegments.length === pathSegments.length ? captures : null;
}

const ASSET_CONTENT_TYPES: Record<string, string> = {
  css: "text/css; charset=utf-8",
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  json: "application/json",
  svg: "image/svg+xml",
  txt: "text/plain; charset=utf-8",
  xml: "application/xml",
};

function applyManagedHeaders(headers: Headers, managed: Record<string, string>): boolean {
  let managedReferrer = false;
  for (const [name, value] of Object.entries(managed)) {
    if (name !== "content-type" && !headers.has(name)) {
      headers.set(name, value);
      if (name === "referrer-policy") {
        managedReferrer = true;
      }
    }
  }
  return managedReferrer;
}

function applyRuleHeaders(
  headers: Headers,
  rule: StaticHeaderRule,
  captures: Record<string, string>,
): boolean {
  let setReferrer = false;
  for (const [name, value] of rule.headers) {
    if (name.toLowerCase() === "referrer-policy") {
      setReferrer = true;
    }
    headers.set(
      name,
      value.replaceAll(/:(?<name>[A-Za-z][A-Za-z0-9_]*)/gu, (whole, capture: string) =>
        Object.hasOwn(captures, capture) ? (captures[capture] as string) : whole,
      ),
    );
  }
  for (const name of rule.detach ?? []) {
    headers.delete(name);
  }
  return setReferrer;
}

function applyHeaderRules(
  headers: Headers,
  rules: readonly StaticHeaderRule[],
  targets: string[],
): { matchedWildcard: boolean; setReferrer: boolean } {
  let matchedWildcard = false;
  let setReferrer = false;
  for (const rule of rules) {
    for (const target of targets) {
      const captures = matchPattern(rule.pattern, target);
      if (captures !== null) {
        if (rule.pattern.includes("*")) {
          matchedWildcard = true;
        }
        if (applyRuleHeaders(headers, rule, captures)) {
          setReferrer = true;
        }
      }
    }
  }
  return { matchedWildcard, setReferrer };
}

export function applyStaticHeaders(args: {
  assetPath?: string | undefined;
  cacheAssets?: boolean | undefined;
  csp: string | undefined;
  pathname: string;
  response: Response;
  rules: readonly StaticHeaderRule[];
}): Response {
  const headers = new Headers(args.response.headers),
    extension = args.assetPath?.split(".").at(-1)?.toLowerCase(),
    inferred = extension === undefined ? undefined : ASSET_CONTENT_TYPES[extension],
    existing = headers.get("content-type"),
    generic =
      existing === null ||
      ["application/octet-stream", "text/plain", "text/plain;charset=utf-8"].includes(
        existing.toLowerCase().replaceAll(" ", ""),
      );
  if (inferred !== undefined && generic) {
    headers.set("content-type", inferred);
  }
  const contentType = headers.get("content-type") ?? inferred ?? "",
    managed = staticHeaders(contentType, args.csp, args.assetPath ?? args.pathname);
  if (args.cacheAssets === false) {
    delete managed["cache-control"];
  }
  const managedReferrer = applyManagedHeaders(headers, managed),
    targets = [args.pathname];
  if (args.assetPath !== undefined) {
    targets.push(`/${args.assetPath.replace(/^\//u, "")}`);
  }
  const { matchedWildcard, setReferrer } = applyHeaderRules(headers, args.rules, targets);
  if (matchedWildcard && managedReferrer && !setReferrer) {
    headers.delete("referrer-policy");
  }
  return new Response(args.response.body, {
    headers,
    status: args.response.status,
    statusText: args.response.statusText,
  });
}
