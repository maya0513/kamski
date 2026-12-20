import { defineIsland } from "@kamski-js/frontend";
import { useState } from "preact/hooks";
import { button } from "../styles/vanilla.css.ts";

export function VanillaToggle() {
  const [shown, setShown] = useState(false);
  return (
    <p>
      <button
        class={button}
        onClick={() => {
          setShown(!shown);
        }}
        type="button"
      >
        Toggle note
      </button>
      {shown ? <span> vanilla note</span> : null}
    </p>
  );
}

export default defineIsland(VanillaToggle, { trigger: "load" });
