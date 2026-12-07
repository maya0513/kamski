import { createMemorySessionStore, createSessionManager } from "@kamski-js/backend";

/**
 * セッション部品の例：署名付き Cookie とメモリ保存のマネージャを
 * アプリ側で1つ用意し、createCtx（ctx）とエンドポイント宣言
 * （requirement）の両方から同じものを使う。secret は例示用の固定値
 * であり、実際のアプリでは環境から渡す。
 */
export interface SessionData {
  name: string;
}

export const sessions = createSessionManager<SessionData>({
  secret: "example-secret-do-not-use-in-production",
  store: createMemorySessionStore<SessionData>(),
  ttlSeconds: 3600,
});
