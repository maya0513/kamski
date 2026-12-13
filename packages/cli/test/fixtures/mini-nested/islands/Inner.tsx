import { defineIsland } from "@kamski-js/frontend";

function Inner(props: { note: string }) {
  return <span>inner {props.note}</span>;
}

export default defineIsland(Inner, { trigger: "load" });
