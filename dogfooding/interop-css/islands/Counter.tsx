import { defineIsland } from "@kamski-js/frontend";
import { useState } from "preact/hooks";
import styles from "./counter.module.css";

export function Counter() {
  const [count, setCount] = useState(0);
  return (
    <button
      class={styles.button}
      onClick={() => {
        setCount(count + 1);
      }}
      type="button"
    >
      Count {count}
    </button>
  );
}

export default defineIsland(Counter, { trigger: "load" });
