import { defineIsland } from "@kamski-js/frontend";

export interface StaticNoteProps {
  note: string;
}

export function StaticNote(props: StaticNoteProps) {
  return (
    <aside>
      <h2>Printed roster</h2>
      <p>{props.note}</p>
    </aside>
  );
}

export default defineIsland(StaticNote, { trigger: "none" });
