import { defineIsland } from "@kamski-js/frontend";

export interface FieldNoteProps {
  note: string;
}

export function FieldNote(props: FieldNoteProps) {
  return (
    <aside>
      <h2>Field note of the day</h2>
      <p>{props.note}</p>
    </aside>
  );
}

export default defineIsland(FieldNote, { trigger: "visible" });
