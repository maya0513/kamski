/**
 * 認証の枠のデモ用スタブ。
 *
 * 本物のトークン検証やセッションは今回作らない。これは requirement
 * （リクエスト毎の値を生む部品）の形を示すための最小の例であり、
 * ヘッダ x-demo-user の値をそのまま「ユーザー名」として通すだけ
 * である。実物の認証は、この部品の内側を差し替えて実現する。
 */
import { json, requirement } from "../../src/index.ts";

export interface DemoUser {
  name: string;
}

export const demoUser = requirement<DemoUser, unknown>("demoUser", (request) => {
  const name = request.headers.get("x-demo-user");
  if (name === null) {
    return { ok: false, response: json(401, { error: "unauthorized" }) };
  }
  return { ok: true, value: { name } };
});
