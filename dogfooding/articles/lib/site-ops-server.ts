import { defineMiddleware, defineServerPlugin } from "@kamski-js/frontend";

interface SiteOpsServerOptions {
  noindexPaths: string[];
}

export const observedStatuses: number[] = [];

function noindexPaths(options: SiteOpsServerOptions): string[] {
  if (
    !Array.isArray(options.noindexPaths) ||
    options.noindexPaths.some((path) => typeof path !== "string" || !path.startsWith("/"))
  ) {
    throw new TypeError("site-ops server options noindexPaths must be an array of absolute paths");
  }
  return options.noindexPaths;
}

export default defineServerPlugin<SiteOpsServerOptions>((options) => {
  const noindex = new Set(noindexPaths(options));
  return {
    hooks: {
      onResponse: (response) => {
        observedStatuses.push(response.status);
      },
    },
    middleware: defineMiddleware(async (request, next) => {
      const startedAt = performance.now(),
        response = await next(),
        duration = Math.max(0, performance.now() - startedAt);
      response.headers.set("server-timing", `app;dur=${duration.toFixed(1)}`);
      if (noindex.has(new URL(request.url).pathname)) {
        response.headers.set("x-robots-tag", "noindex");
      }
      return response;
    }),
  };
});
