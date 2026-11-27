export const prerender = false;

export function GET(context: { request: Request }) {
  return Response.json({
    custom: context.request.headers.get("x-custom") ?? "",
    live: true,
    url: new URL(context.request.url).pathname,
  });
}
