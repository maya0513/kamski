import { defineEndpoint, v } from "@kamski-js/backend";

export default defineEndpoint(
  {
    auth: "public",
    input: { body: v.object({ text: v.string() }) },
    method: "POST",
    output: v.object({ echo: v.string() }),
    path: "/api/echo",
  },
  (input) => ({ echo: input.body.text }),
);
