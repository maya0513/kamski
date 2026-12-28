export type MiddlewareNext = () => Promise<Response>;

export type Middleware = (request: Request, next: MiddlewareNext) => Promise<Response>;

export function defineMiddleware(middleware: Middleware): Middleware {
  if (typeof middleware !== "function") {
    throw new TypeError(
      "middleware must be declared with defineMiddleware((request, next) => next())",
    );
  }
  return middleware;
}

export async function applyMiddleware(
  middleware: Middleware | { module: { middleware: Middleware | null } },
  request: Request,
  next: MiddlewareNext,
): Promise<Response> {
  if (typeof middleware !== "function") {
    const declared = middleware.module.middleware;
    return declared === null ? next() : applyMiddleware(declared, request, next);
  }
  let downstream: Promise<Response> | null = null;
  const memoizedNext: MiddlewareNext = async () => {
    downstream ??= next();
    const response = await downstream;
    return response;
  };
  const response: unknown = await middleware(request, memoizedNext);
  if (!(response instanceof Response)) {
    throw new TypeError(
      "middleware must return a Response: return next() or a Response of its own",
    );
  }
  return response;
}
