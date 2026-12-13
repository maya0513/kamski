export type Middleware = (
  request: Request,
  next: () => Promise<Response>,
) => Promise<Response> | Response;

export function defineMiddleware(middleware: Middleware): Middleware {
  if (typeof middleware !== "function") {
    throw new TypeError("middleware declaration must be a function");
  }
  return middleware;
}
