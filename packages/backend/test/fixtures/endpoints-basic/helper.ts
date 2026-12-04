import { requirement } from "../../../src/index.ts";

/** endpoints-basic の get-user が使う fixture 用 requirement（常に成功）。 */
export const fixtureUser = requirement<{ name: string }, unknown>("fixtureUser", () => ({
  ok: true,
  value: { name: "fixture" },
}));

// このファイルには default export がないため、発見では読み飛ばされる。
