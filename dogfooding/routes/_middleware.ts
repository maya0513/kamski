import type { Middleware } from "@kamski-js/frontend";
import { nonceFor } from "../lib/csp.ts";

const middleware: Middleware = async (request, next) => {
  const url = new URL(request.url);
  if (url.pathname === "/home") {
    return new Response(null, { headers: { location: "/" }, status: 301 });
  }
  const response = await next();
  response.headers.set("x-saurus-institute", "dogfooding");
  if (response.headers.get("content-type")?.includes("text/html") === true) {
    response.headers.set(
      "content-security-policy",
      `script-src 'self' 'nonce-${nonceFor(request)}'`,
    );
  }
  return response;
};

export default middleware;
