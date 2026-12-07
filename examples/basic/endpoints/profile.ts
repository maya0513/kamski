import { endpoint, v } from "@kamski-js/backend";
import { sessions } from "../sessions.ts";

/**
 * セッション＋CSRF の例：変更系エンドポイントが、セッション
 * requirement と CSRF requirement を宣言で明示する。セッションが
 * なければ 401、CSRF トークン（login が返した値）が
 * x-csrf-token ヘッダになければ 403 になる。dispatcher の処理
 * 順序は変えず、関所は requirement として合成される。
 */
export default endpoint(
  {
    auth: { requires: [sessions.sessionRequirement(), sessions.csrfRequirement()] },
    input: { body: v.object({ name: v.string({ minLength: 1 }) }) },
    method: "POST",
    output: v.object({ name: v.string() }),
    path: "/api/profile",
  },
  async (input, _ctx, [session]) => {
    await sessions.updateSession(session.id, { name: input.body.name });
    return { name: input.body.name };
  },
);
