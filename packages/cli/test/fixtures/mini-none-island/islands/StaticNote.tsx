import { defineIsland } from "@kamski-js/frontend";

function StaticNote(props: { note: string }) {
  return <aside>{props.note}</aside>;
}

export default defineIsland(StaticNote, { trigger: "none" });
