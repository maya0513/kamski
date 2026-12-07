export type Middleware = (
  request: Request,
  next: () => Promise<Response>,
) => Promise<Response> | Response;
