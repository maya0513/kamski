const REFERRER_POLICY = "same-origin";
const X_CONTENT_TYPE_OPTIONS = "nosniff";
const X_FRAME_OPTIONS = "SAMEORIGIN";
const SVG_CONTENT_SECURITY_POLICY = "sandbox";

export function htmlHeaders(csp?: string): Record<string, string> {
  return {
    "cache-control": "private, no-store",
    ...(csp === undefined ? {} : { "content-security-policy": csp }),
    "content-type": "text/html; charset=utf-8",
    "referrer-policy": REFERRER_POLICY,
    "x-content-type-options": X_CONTENT_TYPE_OPTIONS,
    "x-frame-options": X_FRAME_OPTIONS,
  };
}

export function textHeaders(): Record<string, string> {
  return {
    "cache-control": "private, no-store",
    "content-type": "text/plain; charset=utf-8",
    "referrer-policy": REFERRER_POLICY,
    "x-content-type-options": X_CONTENT_TYPE_OPTIONS,
  };
}

export function redirectHeaders(location: string): Record<string, string> {
  return {
    "cache-control": "private, no-store",
    location,
    "referrer-policy": REFERRER_POLICY,
    "x-content-type-options": X_CONTENT_TYPE_OPTIONS,
  };
}

function staticPolicy(contentType: string, csp: string | undefined): string | undefined {
  if (contentType.startsWith("image/svg+xml")) {
    return SVG_CONTENT_SECURITY_POLICY;
  }
  if (contentType.startsWith("text/html")) {
    return csp;
  }
  return undefined;
}

export function assetCacheControl(assetPath: string | undefined): string | undefined {
  if (assetPath === undefined || !assetPath.startsWith("assets/") || !assetPath.endsWith(".js")) {
    return undefined;
  }
  const file = assetPath.slice(assetPath.lastIndexOf("/") + 1);
  return /^shared-[A-Za-z0-9_-]+\.js$/u.test(file)
    ? "public, max-age=31536000, immutable"
    : "public, max-age=3600";
}

export function staticHeaders(
  contentType: string,
  csp?: string,
  assetPath?: string,
): Record<string, string> {
  const isHtml = contentType.startsWith("text/html"),
    policy = staticPolicy(contentType, csp),
    cacheControl = assetCacheControl(assetPath);
  return {
    "content-type": contentType,
    "referrer-policy": REFERRER_POLICY,
    "x-content-type-options": X_CONTENT_TYPE_OPTIONS,
    ...(cacheControl === undefined ? {} : { "cache-control": cacheControl }),
    ...(isHtml ? { "x-frame-options": X_FRAME_OPTIONS } : {}),
    ...(policy === undefined ? {} : { "content-security-policy": policy }),
  };
}

export function headersFileRules(csp?: string): readonly {
  pattern: string;
  headers: readonly (readonly [string, string])[];
}[] {
  return [
    {
      pattern: "/*",
      headers: [
        ["Referrer-Policy", REFERRER_POLICY],
        ["X-Content-Type-Options", X_CONTENT_TYPE_OPTIONS],
      ],
    },
    {
      pattern: "/*.html",
      headers: [
        ["X-Frame-Options", X_FRAME_OPTIONS],
        ...(csp === undefined
          ? []
          : [["Content-Security-Policy", csp] as readonly [string, string]]),
      ],
    },
    { pattern: "/*.svg", headers: [["Content-Security-Policy", SVG_CONTENT_SECURITY_POLICY]] },
    { pattern: "/assets/*", headers: [["Cache-Control", "public, max-age=3600"]] },
    {
      pattern: "/assets/shared-*.js",
      headers: [["Cache-Control", "public, max-age=31536000, immutable"]],
    },
  ];
}

export interface StaticHeaderRule {
  pattern: string;
  headers: readonly (readonly [string, string])[];
  detach: readonly string[];
}

interface MutableStaticHeaderRule {
  pattern: string;
  headers: [string, string][];
  detach: string[];
}

function parseHeadersLine(
  rules: MutableStaticHeaderRule[],
  current: MutableStaticHeaderRule | null,
  line: string,
): MutableStaticHeaderRule | null {
  const trimmed = line.trim();
  if (trimmed === "" || trimmed.startsWith("#")) {
    return current;
  }
  if (!/^\s/u.test(line)) {
    const rule: MutableStaticHeaderRule = { detach: [], headers: [], pattern: trimmed };
    rules.push(rule);
    return rule;
  }
  if (current === null) {
    return current;
  }
  if (trimmed.startsWith("!")) {
    const name = trimmed.slice(1).trim();
    if (name !== "") {
      current.detach.push(name);
    }
    return current;
  }
  const colon = trimmed.indexOf(":");
  if (colon > 0) {
    current.headers.push([trimmed.slice(0, colon).trim(), trimmed.slice(colon + 1).trim()]);
  }
  return current;
}

export function parseHeadersFile(source: string): StaticHeaderRule[] {
  const rules: MutableStaticHeaderRule[] = [];
  let current: MutableStaticHeaderRule | null = null;
  for (const line of source.split(/\r?\n/u)) {
    current = parseHeadersLine(rules, current, line);
  }
  return rules.filter((rule) => rule.headers.length > 0 || rule.detach.length > 0);
}

interface CompiledHeaderPattern {
  names: string[];
  regex: RegExp;
}

const headerPatternCache = new Map<string, CompiledHeaderPattern>();
const managedHeaderCache = new WeakMap<readonly StaticHeaderRule[], ReadonlySet<string>>();

function compileHeaderPattern(pattern: string): CompiledHeaderPattern {
  const cached = headerPatternCache.get(pattern);
  if (cached !== undefined) {
    return cached;
  }
  const names: string[] = [],
    source = pattern
      .split(/(?<token>\*|:[A-Za-z][A-Za-z0-9_]*)/u)
      .map((part) => {
        if (part === "*") {
          names.push("*");
          return `(?<g${names.length - 1}>.*)`;
        }
        if (part.startsWith(":")) {
          names.push(part.slice(1));
          return `(?<g${names.length - 1}>[^/]+)`;
        }
        return part.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
      })
      .join(""),
    compiled = { names, regex: new RegExp(`^${source}$`, "u") };
  if (headerPatternCache.size >= 128) {
    headerPatternCache.delete(headerPatternCache.keys().next().value as string);
  }
  headerPatternCache.set(pattern, compiled);
  return compiled;
}

function matchHeaderPattern(
  pattern: string,
  pathname: string,
): Record<string, string | undefined> | null {
  const { names, regex } = compileHeaderPattern(pattern),
    match = regex.exec(pathname);
  if (match === null) {
    return null;
  }
  const values: Record<string, string | undefined> = Object.create(null) as Record<
    string,
    string | undefined
  >;
  for (const [index, name] of names.entries()) {
    values[name] = match.groups?.[`g${index}`];
  }
  return values;
}

function managedHeaders(rules: readonly StaticHeaderRule[]): ReadonlySet<string> {
  let managed = managedHeaderCache.get(rules);
  if (managed === undefined) {
    managed = new Set(rules.flatMap((rule) => rule.headers.map(([name]) => name.toLowerCase())));
    managedHeaderCache.set(rules, managed);
  }
  return managed;
}

function assetContentType(assetPath: string | undefined, declared: string): string {
  const lower = assetPath?.toLowerCase();
  if (lower?.endsWith(".html") === true) {
    return "text/html; charset=utf-8";
  }
  if (lower?.endsWith(".svg") === true) {
    return "image/svg+xml";
  }
  return declared;
}

export function applyStaticHeaders(args: {
  response: Response;
  pathname: string;
  assetPath?: string;
  cacheAssets?: boolean | undefined;
  csp: string | undefined;
  rules: readonly StaticHeaderRule[];
}): Response {
  const { response, pathname, csp, rules } = args,
    headers = new Headers(response.headers),
    contentType = assetContentType(args.assetPath, headers.get("content-type") ?? ""),
    managed = managedHeaders(rules),
    framework = staticHeaders(
      contentType,
      csp,
      args.cacheAssets === false ? undefined : (args.assetPath ?? args.pathname.slice(1)),
    );
  if (contentType !== "") {
    headers.set("content-type", contentType);
  }
  for (const [name, value] of Object.entries(framework)) {
    if (name !== "content-type" && !managed.has(name) && !headers.has(name)) {
      headers.set(name, value);
    }
  }
  const targets =
    args.assetPath === undefined || `/${args.assetPath}` === pathname
      ? [pathname]
      : [`/${args.assetPath}`, pathname];
  for (const rule of rules) {
    for (const target of targets) {
      const values = matchHeaderPattern(rule.pattern, target);
      if (values !== null) {
        for (const name of rule.detach) {
          headers.delete(name);
        }
        for (const [name, value] of rule.headers) {
          headers.set(
            name,
            value.replaceAll(
              /:(?<key>[A-Za-z][A-Za-z0-9_]*)/gu,
              (whole, key: string) => values[key] ?? whole,
            ),
          );
        }
      }
    }
  }
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
}
