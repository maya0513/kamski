import { defineIsland } from "@kamski-js/frontend";
import { useState } from "preact/hooks";

export interface FinishedToggleProps {
  finished: number;
  total: number;
}

export function FinishedToggle(props: FinishedToggleProps) {
  const [showFinished, setShowFinished] = useState(false);
  return (
    <p class="mt-4">
      <button
        class="rounded bg-emerald-600 px-3 py-1 text-white hover:bg-emerald-700"
        onClick={() => {
          setShowFinished(!showFinished);
        }}
        type="button"
      >
        {showFinished ? "Hide finished count" : "Show finished count"}
      </button>{" "}
      {showFinished ? (
        <span class="font-medium">
          {props.finished} of {props.total} finished
        </span>
      ) : null}
    </p>
  );
}

export default defineIsland(FinishedToggle, { trigger: "load" });
