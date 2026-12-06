import { endpoint, json, requirement, v } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";

/**
 * 認証 requirement の例：Authorization: Bearer <ctx.token> がなければ
 * 401 を返し、通れば解決値（ユーザー）がハンドラの第3引数に届く。
 * 方式そのものは利用側の実装であり、ここでは形だけを示す。
 */
const currentUser = requirement<{ id: string; name: string }, AppCtx>(
  "currentUser",
  (request, ctx) => {
    if (request.headers.get("authorization") !== `Bearer ${ctx.token}`) {
      return { ok: false, response: json(401, { error: "unauthorized" }) };
    }
    return { ok: true, value: { id: "7", name: "Ada" } };
  },
);

export default endpoint(
  {
    auth: { requires: [currentUser] },
    method: "GET",
    output: v.object({ id: v.string(), name: v.string() }),
    path: "/api/me",
  },
  (_input, _ctx, [user]) => user,
);
