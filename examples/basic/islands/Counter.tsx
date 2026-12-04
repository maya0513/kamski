import { useSignal } from "@preact/signals";
import { defineIsland } from "@kamski-js/frontend";

/**
 * island：SSR で静的 HTML になり、ブラウザでハイドレーションされる。
 * props は kamski の serializer を通ってサーバ→クライアントの境界を
 * 越えるため、Date と Map が旅を生き延びる（docs/design.md 参照）。
 */
function Counter(props: { initial: number; since: Date; tags: Map<string, string> }) {
  const count = useSignal(props.initial);
  return (
    <section>
      <button type="button" onClick={() => (count.value += 1)}>
        count {count.value}
      </button>
      <p>counting since {props.since.toISOString()}</p>
      <p>tags: {[...props.tags.keys()].join(", ")}</p>
    </section>
  );
}

export default defineIsland(Counter, { trigger: "load" });
