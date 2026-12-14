import { defineMiddleware } from "@kamski-js/frontend";

export default defineMiddleware(async (request, next) => {
  const url = new URL(request.url);
  if (url.pathname === "/blocked") {
    return new Response("blocked by middleware", { status: 403 });
  }
  const response = await next();
  response.headers.set("x-middleware", "applied");
  return response;
};

export default middleware;
