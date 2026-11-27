export function GET() {
  return Response.json({ method: "GET", note: "この出力は静的ビルドで dist に書かれる" });
}

export async function POST(context: { request: Request }) {
  const body = await context.request.text();
  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8", "x-example-echo": "yes" },
    status: 201,
  });
}
