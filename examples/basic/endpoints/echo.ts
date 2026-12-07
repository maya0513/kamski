import { endpoint, v } from "@kamski-js/backend";

/** 入力検証の例：body の text（1文字以上の文字列）が必須で、検証エラーは 400 になる。 */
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
