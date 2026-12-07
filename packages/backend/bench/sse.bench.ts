import { bench, group, run } from "mitata";
import { createSseStream, formatSseEvent } from "../src/sse.ts";

/**
 * SSE のベンチ（第2回チューニングで追加）：
 * イベント整形そのものの費用と、ストリームへ100件流す費用を見る。
 * 配信の実スループットはアダプタとネットワークの話であり、
 * ここではフレームワーク側の上乗せだけを測る。
 */

group("sse", () => {
  bench("formatSseEvent (data only)", () => {
    formatSseEvent({ data: "hello" });
  });
  bench("formatSseEvent (id + event + data)", () => {
    formatSseEvent({ data: "hello", event: "tick", id: "42" });
  });
  bench("stream 100 events (enqueue + read)", async () => {
    const stream = createSseStream();
    for (let i = 0; i < 100; i += 1) {
      stream.send({ data: `event ${i}` });
    }
    stream.close();
    await stream.response.text();
  });
});

await run();
