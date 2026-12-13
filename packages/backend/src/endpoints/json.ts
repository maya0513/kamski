export function json(status: number, value: unknown): Response {
  return Response.json(value ?? null, { status });
}
