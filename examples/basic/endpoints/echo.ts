import { endpoint, v } from "@kamski-js/backend";

export default endpoint(
  {
    auth: "public",
    input: { body: v.object({ text: v.string({ minLength: 1 }) }) },
    method: "POST",
    output: v.object({ echo: v.string() }),
    path: "/api/echo",
  },
  (input) => ({ echo: input.body.text }),
);
