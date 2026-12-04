import type { Middleware } from "@kamski-js/frontend";

const middleware: Middleware = async (request, next) => {
  const url = new URL(request.url);
  if (url.pathname === "/teapot") {
    return new Response("short and stout", { status: 418 });
  }
  const response = await next();
  response.headers.set("x-example-middleware", "basic");
  return response;
};

export default middleware;
