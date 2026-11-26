export function GET() {
  return new Response("made", {
    headers: { "content-type": "text/plain", "x-made": "yes" },
    status: 201,
  });
}
