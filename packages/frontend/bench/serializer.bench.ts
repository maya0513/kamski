import { bench, group, run } from "mitata";
import { deserialize, serialize } from "../src/serializer.ts";

const shared = { id: 42, name: "shared" };
const payload = {
  title: "benchmark payload",
  count: 1234,
  ratio: 1.5,
  when: new Date("2026-11-26T00:00:00.000Z"),
  pattern: /ab+c/giu,
  tags: new Set(["a", "b", "c"]),
  lookup: new Map<string, unknown>([
    ["one", 1],
    ["two", { nested: [1, 2, 3] }],
  ]),
  items: Array.from({ length: 50 }, (_, i) => ({ i, shared })),
  big: 9_007_199_254_740_993n,
};
const encoded = serialize(payload);
const jsonOnly = {
  title: "benchmark payload",
  count: 1234,
  items: Array.from({ length: 50 }, (_, i) => ({ i })),
};
const jsonEncoded = JSON.stringify(jsonOnly);
const plainEncoded = serialize(jsonOnly);

group("serializer", () => {
  bench("serialize rich payload", () => serialize(payload));
  bench("deserialize rich payload", () => deserialize(encoded));
  bench("round-trip rich payload", () => deserialize(serialize(payload)));
  bench("JSON.stringify plain payload (baseline)", () => JSON.stringify(jsonOnly));
  bench("JSON.parse plain payload (baseline)", () => JSON.parse(jsonEncoded));
  bench("serialize plain payload", () => serialize(jsonOnly));
  bench("deserialize plain payload", () => deserialize(plainEncoded));
});

await run();
