import { defineEndpoint } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";

export default defineEndpoint(
  {
    auth: "public",
    input: { body: v.object({ text: v.string() }) },
    invalidates: [],
    method: "POST",
    output: v.object({ echo: v.string() }),
    path: "/api/echo",
  },
  (input) => ({ echo: input.body.text }),
);
