export const REFERRER_POLICY = "same-origin";
export const X_CONTENT_TYPE_OPTIONS = "nosniff";
export const X_FRAME_OPTIONS = "SAMEORIGIN";
export const SVG_CONTENT_SECURITY_POLICY = "sandbox";

export function htmlHeaders(): Record<string, string> {
  return {
    "cache-control": "private, no-store",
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

export function staticHeaders(contentType: string): Record<string, string> {
  return {
    "content-type": contentType,
    "referrer-policy": REFERRER_POLICY,
    "x-content-type-options": X_CONTENT_TYPE_OPTIONS,
    ...(contentType.startsWith("text/html") ? { "x-frame-options": X_FRAME_OPTIONS } : {}),
    ...(contentType === "image/svg+xml"
      ? { "content-security-policy": SVG_CONTENT_SECURITY_POLICY }
      : {}),
  };
}

export const HEADERS_FILE_RULES: readonly {
  pattern: string;
  headers: readonly (readonly [string, string])[];
}[] = [
  {
    pattern: "/*",
    headers: [
      ["Referrer-Policy", REFERRER_POLICY],
      ["X-Content-Type-Options", X_CONTENT_TYPE_OPTIONS],
    ],
  },
  { pattern: "/*.html", headers: [["X-Frame-Options", X_FRAME_OPTIONS]] },
  { pattern: "/*.svg", headers: [["Content-Security-Policy", SVG_CONTENT_SECURITY_POLICY]] },
];
