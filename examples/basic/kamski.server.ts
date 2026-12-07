import type { SessionManager } from "@kamski-js/backend";
import { sessions, type SessionData } from "./sessions.ts";

/**
 * サーバ設定ファイル：createCtx が用意する ctx は、エンドポイントの
 * dispatcher と全ページの load で共有される（起動時に一度だけ呼ばれる）。
 */
export interface AppCtx {
  sessions: SessionManager<SessionData>;
  siteName: string;
  token: string;
  users: Map<string, { id: string; name: string }>;
  visits: number;
}

export function createCtx(): AppCtx {
  return {
    sessions,
    siteName: "kamski basic",
    token: "demo-token",
    users: new Map([["7", { id: "7", name: "Ada" }]]),
    visits: 0,
  };
}
