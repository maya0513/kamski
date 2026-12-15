import { defineIsland } from "@kamski-js/frontend";

export function CompactPanel() {
  return (
    <section>
      <h2>Pocket radio</h2>
      <p>
        Channel 3 is for gate traffic, channel 5 is for lunch orders. This panel only hydrates on
        narrow screens, where the crew actually reads it.
      </p>
    </section>
  );
}

export default defineIsland(CompactPanel, { trigger: { media: "(max-width: 700px)" } });
