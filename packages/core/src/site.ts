function parseUrl(value: string, name: string): URL {
  try {
    return new URL(value);
  } catch {
    throw new Error(`${name} must be an absolute URL such as "https://example.com"`);
  }
}

export interface SiteDeclaration {
  site?: string | undefined;
  siteOverrideEnv?: string | undefined;
}

export function normalizeSiteUrl(value: unknown, name: string): string {
  if (typeof value !== "string") {
    throw new TypeError(`${name} must be an absolute URL such as "https://example.com"`);
  }
  const url = parseUrl(value, name);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${name} must be an http(s) URL such as "https://example.com"`);
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    throw new Error(`${name} must not contain credentials, query, or fragment`);
  }
  if (!/^\/*$/u.test(url.pathname)) {
    throw new Error(
      `${name} must be an origin without a path prefix such as "https://example.com": serving under a path prefix is not supported, so remove "${url.pathname}" from ${name}`,
    );
  }
  return url.origin;
}

export function assertSiteOverrideEnvName(value: unknown, name: string): string {
  if (typeof value !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(value)) {
    throw new Error(`${name} must be an environment variable name such as "SITE_URL"`);
  }
  return value;
}

export function resolveSite(
  declaration: SiteDeclaration,
  env?: Record<string, string | undefined>,
): string | undefined {
  const overrideName =
    declaration.siteOverrideEnv === undefined
      ? undefined
      : assertSiteOverrideEnvName(declaration.siteOverrideEnv, "siteOverrideEnv");
  if (overrideName !== undefined) {
    const override = (env ?? process.env)[overrideName];
    if (override !== undefined) {
      return normalizeSiteUrl(override, overrideName);
    }
  }
  return declaration.site === undefined ? undefined : normalizeSiteUrl(declaration.site, "site");
}

export function absoluteSiteUrl(site: string | undefined, path: string): string {
  if (
    typeof path !== "string" ||
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.startsWith("/\\")
  ) {
    throw new Error('absoluteSiteUrl path must be a site-relative path starting with a single "/"');
  }
  if (site === undefined) {
    throw new Error(
      `cannot build an absolute URL for "${path}" without a site: declare site in the config`,
    );
  }
  return `${normalizeSiteUrl(site, "site")}${path}`;
}
