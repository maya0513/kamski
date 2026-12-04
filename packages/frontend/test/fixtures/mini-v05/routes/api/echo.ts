export function GET() {
  return Response.json({ method: "GET" });
}

export async function POST(context: { request: Request }) {
  const body = await context.request.text();
  return new Response(body, {
    headers: {
      "content-type": "text/plain",
      "x-echo": "yes",
      "x-echo-custom": context.request.headers.get("x-custom") ?? "",
      "x-echo-multi": context.request.headers.get("x-multi") ?? "",
      "x-echo-cookie": context.request.headers.get("set-cookie") ?? "",
    },
    status: 201,
  });
}

export function PUT() {
  return new Response("put accepted", { status: 202 });
}
