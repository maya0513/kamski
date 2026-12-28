export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body ?? null), {
    headers: { "content-type": "application/json; charset=utf-8" },
    status,
  });
}
