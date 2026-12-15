export type Middleware = (
  request: Request,
  next: () => Promise<Response>,
) => Promise<Response> | Response;

export function defineMiddleware(middleware: Middleware): Middleware {
  if (typeof middleware !== "function") {
    throw new TypeError(
      "middleware must be declared with defineMiddleware((request, next) => ...)",
    );
  }
  return middleware;
}

export async function applyMiddleware(
  middleware: Middleware,
  request: Request,
  run: () => Promise<Response>,
): Promise<Response> {
  const state: { pending?: Promise<Response> } = {};
  const next = async (): Promise<Response> => {
    state.pending ??= (async (): Promise<Response> => {
      const response = await run();
      return new Response(response.body, response);
    })();
    const response = await state.pending;
    return response;
  };
  const answered: unknown = await middleware(request, next);
  if (!(answered instanceof Response)) {
    throw new TypeError(
      "middleware must return a Response: return next() or a Response of its own",
    );
  }
  return answered;
}
