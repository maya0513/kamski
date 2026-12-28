export function originAllowed(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) {
    return true;
  }
  try {
    const originUrl = new URL(origin);
    const host = request.headers.get("host") ?? new URL(request.url).host;
    return originUrl.host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}
