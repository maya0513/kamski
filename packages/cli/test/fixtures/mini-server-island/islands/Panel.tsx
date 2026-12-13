import { defineIsland } from "@kamski-js/frontend";

function Panel(props: { label: string }) {
  return <section>{props.label}</section>;
}

export default defineIsland(Panel, { trigger: "load" });
