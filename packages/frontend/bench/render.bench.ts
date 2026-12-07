import { useSignal } from "@preact/signals";
import { bench, group, run } from "mitata";
import { type ComponentChildren, h } from "preact";
import { renderToString } from "preact-render-to-string";
import { defineIsland } from "../src/render/island.ts";
import { renderDocument, renderPage } from "../src/render/render.ts";

function Counter(props: { initial: number }): ComponentChildren {
  const count = useSignal(props.initial);
  return h(
    "button",
    {
      type: "button",
      onClick: () => {
        count.value += 1;
      },
    },
    `count ${count.value}`,
  );
}
const CounterIsland = defineIsland(Counter, { trigger: "load" });
const islandInfo = new Map<object, { name: string; src: string }>([
  [CounterIsland.definition, { name: "Counter", src: "/assets/islands/Counter.js" }],
]);

function PlainPage(): ComponentChildren {
  return h(
    "main",
    null,
    h("h1", null, "plain"),
    Array.from({ length: 20 }, (_, i) => h("p", { key: i }, `paragraph ${i}`)),
  );
}

function IslandPage(): ComponentChildren {
  return h(
    "main",
    null,
    h("h1", null, "islands"),
    h(CounterIsland, { initial: 1 }),
    h(CounterIsland, { initial: 2 }),
    h(CounterIsland, { initial: 3 }),
  );
}

group("render", () => {
  bench("renderToString plain page (baseline)", () => renderToString(h(PlainPage, null)));
  bench("renderPage plain page (no islands)", () => renderPage(h(PlainPage, null)));
  bench("renderPage 3 islands", () => renderPage(h(IslandPage, null), { islandInfo }));
  bench("renderDocument 3 islands + loader", () =>
    renderDocument({
      page: renderPage(h(IslandPage, null), { islandInfo }),
      title: "bench",
      loaderSrc: "/assets/client.js",
    }));
});

await run();
