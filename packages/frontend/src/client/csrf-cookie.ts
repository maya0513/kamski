export const DEFAULT_CSRF_COOKIE = "kamski_csrf";

export function readCsrfToken(cookieName: string = DEFAULT_CSRF_COOKIE): string | null {
  if (typeof document === "undefined") {
    return null;
  }
  for (const part of document.cookie.split(";")) {
    const trimmed = part.trim(),
      equals = trimmed.indexOf("=");
    if (equals !== -1 && trimmed.slice(0, equals) === cookieName) {
      const value = trimmed.slice(equals + 1);
      return value === "" ? null : value;
    }
  }
  return null;
}

export function clearCsrfToken(cookieName: string = DEFAULT_CSRF_COOKIE): void {
  if (typeof document === "undefined") {
    return;
  }
  const secure = cookieName.startsWith("__Host-") ? "; Secure" : "";
  document.cookie = `${cookieName}=; Max-Age=0; Path=/${secure}`;
}
