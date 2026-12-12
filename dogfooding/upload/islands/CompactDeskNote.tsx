import { defineIsland } from "@kamski-js/frontend";

export function CompactDeskNote() {
  return (
    <aside>
      <h2>Pocket desk note</h2>
      <p>On a narrow screen, send the batch first and write captions from the train.</p>
    </aside>
  );
}

export default defineIsland(CompactDeskNote, { trigger: { media: "(max-width: 700px)" } });
