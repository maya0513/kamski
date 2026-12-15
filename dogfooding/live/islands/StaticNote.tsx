import { defineIsland } from "@kamski-js/frontend";

export interface StaticNoteProps {
  note: string;
}

export function StaticNote(props: StaticNoteProps) {
  return (
    <section>
      <h2>Printed roster</h2>
      <p>{props.note}</p>
    </section>
  );
}

export default defineIsland(StaticNote, { trigger: "none" });
