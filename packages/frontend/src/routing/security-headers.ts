export const REFERRER_POLICY = "same-origin";
export const X_CONTENT_TYPE_OPTIONS = "nosniff";
export const X_FRAME_OPTIONS = "SAMEORIGIN";
export const SVG_CONTENT_SECURITY_POLICY = "sandbox";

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
  if (contentType === "image/svg+xml") {
    return SVG_CONTENT_SECURITY_POLICY;
  }
  if (contentType.startsWith("text/html")) {
    return csp;
  }
  return undefined;
}

export function staticHeaders(contentType: string, csp?: string): Record<string, string> {
  const isHtml = contentType.startsWith("text/html"),
    policy = staticPolicy(contentType, csp);
  return {
    "content-type": contentType,
    "referrer-policy": REFERRER_POLICY,
    "x-content-type-options": X_CONTENT_TYPE_OPTIONS,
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
  ];
}
