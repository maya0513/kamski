import type { Middleware } from "@kamski-js/frontend";

const legacyPaths = new Map([
  ["/feed", "/articles.xml"],
  ["/home", "/"],
]);

const middleware: Middleware = async (request, next) => {
  const url = new URL(request.url);
  const legacy = legacyPaths.get(url.pathname);
  if (legacy !== undefined) {
    return new Response(null, { headers: { location: legacy }, status: 301 });
  }
  const response = await next();
  const stamped = new Response(response.body, response);
  stamped.headers.set("x-field-notes", "dogfooding");
  return stamped;
};

export default middleware;
