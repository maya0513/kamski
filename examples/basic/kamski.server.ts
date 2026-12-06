/**
 * サーバ設定ファイル：createCtx が用意する ctx は、エンドポイントの
 * dispatcher と全ページの load で共有される（起動時に一度だけ呼ばれる）。
 */
export interface AppCtx {
  siteName: string;
  token: string;
  users: Map<string, { id: string; name: string }>;
}

export function createCtx(): AppCtx {
  return {
    siteName: "kamski basic",
    token: "demo-token",
    users: new Map([["7", { id: "7", name: "Ada" }]]),
  };
}
