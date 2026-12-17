export const prerender = false;

export function GET() {
  return Response.json({ off: true });
}
