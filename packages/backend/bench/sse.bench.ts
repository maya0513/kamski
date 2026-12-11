import { bench, group, run } from "mitata";
import { createSseStream, formatSseEvent, sseResponse, typedSseResponse } from "../src/sse.ts";
import { v } from "../src/validation/composite.ts";

const typedEvents = {
  discovery: v.object({
    find: v.string(),
    sector: v.string(),
    value: v.number({ min: 0 }),
  }),
  tick: v.number(),
};

async function* typedSource(count: number): AsyncGenerator {
  for (let i = 0; i < count; i += 1) {
    yield {
      data: { find: "a tooth", sector: "Sector 7", value: i },
      event: "discovery",
      id: String(i),
    };
  }
}

async function* invalidTypedSource(count: number): AsyncGenerator {
  for (let i = 0; i < count; i += 1) {
    yield { data: { find: i, sector: "Sector 7", value: i }, event: "discovery" };
  }
}

async function* plainSource(
  count: number,
): AsyncGenerator<{ data: string; event: string; id: string }> {
  for (let i = 0; i < count; i += 1) {
    yield {
      data: `{"find":"a tooth","sector":"Sector 7","value":${i}}`,
      event: "discovery",
      id: String(i),
    };
  }
}

group("sse", () => {
  bench("formatSseEvent (data only)", () => {
    formatSseEvent({ data: "hello" });
  });
  bench("formatSseEvent (id + event + data)", () => {
    formatSseEvent({ data: "hello", event: "tick", id: "42" });
  });
  bench("sseResponse 100 events (untyped, enqueue + read)", async () => {
    await sseResponse(plainSource(100)).text();
  });
  bench("typedSseResponse 100 events (validate + serialize + read)", async () => {
    await typedSseResponse(typedEvents, typedSource(100), () => {}).text();
  });
  bench("typedSseResponse 100 invalid events (validate + drop)", async () => {
    await typedSseResponse(typedEvents, invalidTypedSource(100), () => {}).text();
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
