import { defineMiddleware } from "@kamski-js/frontend";

const legacyPaths = new Map([
  ["/feed", "/articles.xml"],
  ["/home", "/"],
]);

export default defineMiddleware(async (request, next) => {
  const url = new URL(request.url);
  const legacy = legacyPaths.get(url.pathname);
  if (legacy !== undefined) {
    return new Response(null, { headers: { location: legacy }, status: 301 });
  }
  const response = await next();
  response.headers.set("x-field-notes", "dogfooding");
  return response;
};

export default middleware;
