import type { Middleware } from "@kamski-js/frontend";

const middleware: Middleware = async (request, next) => {
  const url = new URL(request.url);
  if (url.pathname === "/home") {
    return new Response(null, { headers: { location: "/" }, status: 301 });
  }
  const response = await next();
  response.headers.set("x-saurus-institute", "dogfooding");
  return response;
};

export default middleware;
