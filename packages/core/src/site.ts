import { lookupEnv } from "./env.ts";

export interface SiteDeclaration {
  site?: string | undefined;
  siteOverrideEnv?: string | undefined;
}

const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/u;

function parseSiteUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function normalizeSiteUrl(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new TypeError(`${label} must be an absolute URL such as "https://example.com"`);
  }
  const url = parseSiteUrl(value);
  if (url === null) {
    throw new Error(`${label} must be an absolute URL such as "https://example.com"`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`${label} must be an http(s) URL such as "https://example.com"`);
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    throw new Error(`${label} must not contain credentials, query, or fragment`);
  }
  if (url.pathname.replace(/\/+$/u, "") !== "") {
    throw new Error(
      `${label} must be an origin without a path prefix such as "https://example.com": serving under a path prefix is not supported, so remove ${JSON.stringify(url.pathname)} from ${label}`,
    );
  }
  return url.origin;
}

export function assertSiteOverrideEnvName(value: unknown, label: string): string {
  if (typeof value !== "string" || !ENV_NAME_PATTERN.test(value)) {
    throw new Error(`${label} must be an environment variable name such as "SITE_URL"`);
  }
  return value;
}

export function resolveSite(declaration: SiteDeclaration, env?: unknown): string | undefined {
  const { site, siteOverrideEnv } = declaration;
  if (siteOverrideEnv !== undefined) {
    assertSiteOverrideEnvName(siteOverrideEnv, "siteOverrideEnv");
    const override = lookupEnv(siteOverrideEnv, env).value;
    if (override !== undefined) {
      return normalizeSiteUrl(override, siteOverrideEnv);
    }
  }
  return site === undefined ? undefined : normalizeSiteUrl(site, "site");
}

export function absoluteSiteUrl(site: string | undefined, path: string): string {
  if (
    typeof path !== "string" ||
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.includes("\\")
  ) {
    throw new Error(
      `absoluteSiteUrl path must be a site-relative path starting with a single "/": ${JSON.stringify(path)}`,
    );
  }
  if (site === undefined) {
    throw new Error(
      `cannot build an absolute URL for ${JSON.stringify(path)} without a site: declare site in kamski.config.ts, or resolve a site declaration with resolveSite when using the backend on its own`,
    );
  }
  return `${normalizeSiteUrl(site, "site")}${path}`;
}
