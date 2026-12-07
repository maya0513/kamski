import { useSignal } from "@preact/signals";
import { defineIsland } from "@kamski-js/frontend";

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
