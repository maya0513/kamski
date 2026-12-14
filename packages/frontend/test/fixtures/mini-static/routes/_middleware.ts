import { defineMiddleware } from "@kamski-js/frontend";

export default defineMiddleware(async (request, next) => {
  const url = new URL(request.url);
  if (url.pathname === "/blocked") {
    return new Response("blocked by middleware", { status: 403 });
  }
  if (url.pathname === "/blank") {
    return new Response(null, { status: 204 });
  }
  if (url.pathname === "/blank-stream") {
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.close();
        },
      }),
    );
  }
  if (url.pathname === "/chunked") {
    const encoder = new TextEncoder();
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode("chunk-one/"));
          controller.enqueue(encoder.encode("chunk-two"));
          controller.close();
        },
      }),
    );
  }
  if (url.pathname === "/fail-error" || url.pathname === "/fail-string") {
    const failure: unknown =
      url.pathname === "/fail-error" ? new Error("stream boom") : "string stream failure";
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.error(failure);
        },
      }),
    );
  }
  const response = await next();
  response.headers.set("x-middleware", "applied");
  return response;
};

export default middleware;
