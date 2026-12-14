import { defineMiddleware } from "@kamski-js/frontend";

export default defineMiddleware(async (request, next) => {
  const url = new URL(request.url);
  if (url.pathname === "/catalog") {
    return new Response(null, { headers: { location: "/products" }, status: 301 });
  }
  const response = await next();
  response.headers.set("x-product-catalog", "dogfooding");
  return response;
};

export default middleware;
