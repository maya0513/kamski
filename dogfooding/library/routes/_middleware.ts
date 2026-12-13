import type { Middleware } from "@kamski-js/frontend";

const middleware: Middleware = async (request, next) => {
  const url = new URL(request.url);
  if (url.pathname === "/catalog") {
    return new Response(null, { headers: { location: "/books" }, status: 301 });
  }
  const response = await next();
  response.headers.set("x-maple-street-library", "dogfooding");
  return response;
};

export default middleware;
