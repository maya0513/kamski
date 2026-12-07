import { endpoint, sseResponse, v } from "@kamski-js/backend";

/**
 * SSE の例：エンドポイントが Response を直接返す経路で、
 * sseResponse が非同期列を text/event-stream のストリームに変える。
 * アダプタは本体をストリーミングのまま流すため、イベントは
 * 生成され次第クライアントへ届く。
 */
async function* ticks(): AsyncGenerator<{ data: string; event: string }> {
  yield { data: "first", event: "tick" };
  yield await Promise.resolve({ data: "second", event: "tick" });
}

export default endpoint(
  {
    auth: "public",
    method: "GET",
    output: v.string(),
    path: "/api/events",
  },
  () => sseResponse(ticks()),
);
