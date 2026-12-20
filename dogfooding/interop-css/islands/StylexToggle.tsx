import { defineIsland } from "@kamski-js/frontend";
import * as stylex from "@stylexjs/stylex";
import { useState } from "preact/hooks";

const styles = stylex.create({
  button: {
    backgroundColor: "rgb(131, 142, 153)",
    color: "white",
  },
});

export function StylexToggle() {
  const [shown, setShown] = useState(false);
  return (
    <p>
      <button
        {...stylex.props(styles.button)}
        onClick={() => {
          setShown(!shown);
        }}
        type="button"
      >
        Toggle note
      </button>
      {shown ? <span> stylex note</span> : null}
    </p>
  );
}

export default defineIsland(StylexToggle, { trigger: "load" });
