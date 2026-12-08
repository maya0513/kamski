import { defineIsland } from "@kamski-js/frontend";

export function DigRadio() {
  return (
    <aside>
      <h2>Dig radio</h2>
      <p>
        Channel 7 is for finds, channel 9 is for lunch orders. This panel only hydrates on narrow
        screens, where the crew actually reads it.
      </p>
    </aside>
  );
}

export default defineIsland(DigRadio, { trigger: { media: "(max-width: 700px)" } });
