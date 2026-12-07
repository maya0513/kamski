import { endpoint, v } from "@kamski-js/backend";
import { sessions } from "../sessions.ts";

/**
 * セッション発行の例：名前を受け取り、セッションを作って
 * Set-Cookie で返す。あわせて CSRF トークンを本文で返し、
 * 変更系エンドポイント（profile）の呼び出し側が
 * x-csrf-token ヘッダで提示できるようにする。
 * ハンドラが Response を直接返すと output の検証は通らない
 * （そのまま通す契約）ため、本文の形は宣言に合わせる責任が
 * アプリ側にある。
 */
export default endpoint(
  {
    auth: "public",
    input: { body: v.object({ name: v.string({ minLength: 1 }) }) },
    method: "POST",
    output: v.object({ csrf: v.string(), name: v.string() }),
    path: "/api/login",
  },
  async (input) => {
    const { session, setCookie } = await sessions.createSession({ name: input.body.name });
    const csrf = await sessions.issueCsrfToken(session.id);
    return new Response(JSON.stringify({ csrf, name: input.body.name }), {
      headers: { "content-type": "application/json", "set-cookie": setCookie },
      status: 200,
    });
  },
);
