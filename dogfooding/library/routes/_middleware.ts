import type { Middleware } from "@kamski-js/frontend";

const middleware: Middleware = async (request, next) => {
  const url = new URL(request.url);
  if (url.pathname === "/catalog") {
    return new Response(null, { headers: { location: "/books" }, status: 301 });
  }
  const response = await next();
  const stamped = new Response(response.body, response);
  stamped.headers.set("x-maple-street-library", "dogfooding");
  return stamped;
};

export default middleware;
