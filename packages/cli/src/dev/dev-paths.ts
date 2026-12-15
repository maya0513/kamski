import type { DevContext } from "./dev-context.ts";

export function isVitePath(ctx: DevContext, pathname: string): boolean {
  return (
    pathname.startsWith("/@") ||
    pathname.startsWith("/node_modules/") ||
    pathname.startsWith("/.kamski/") ||
    pathname.startsWith(`/${ctx.config.islandsDir}/`)
  );
}

export function isDevModulePath(ctx: DevContext, pathname: string, search: string): boolean {
  if (pathname.startsWith("/node_modules/") || pathname === "/@vite/client") {
    return false;
  }
  if (!isVitePath(ctx, pathname) && !/(?:^|[?&])t=/u.test(search)) {
    return false;
  }
  return (
    pathname.startsWith("/@id/") ||
    /\.(?:ts|tsx|js|jsx|mts|mjs|cjs|css|scss|sass|less|json)$/u.test(pathname)
  );
}

export function decodePathname(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

export function isLoopbackHost(host: string | undefined): boolean {
  return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/u.test((host ?? "").toLowerCase());
}
