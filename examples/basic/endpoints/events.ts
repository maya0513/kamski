import { endpoint, sseResponse, v } from "@kamski-js/backend";

async function* ticks(): AsyncGenerator<{ data: string; event: string }> {
  yield { data: "first", event: "tick" };
  yield await Promise.resolve({ data: "second", event: "tick" });
}

export default endpoint(
  {
    auth: "public",
    method: "GET",
    output: v.string(),
    path: "/api/events",
  },
  () => sseResponse(ticks()),
);
