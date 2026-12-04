import { defineIsland } from "@kamski-js/frontend";

function Chip(props: { label: string }) {
  return <span>chip {props.label}</span>;
}

export default defineIsland(Chip, { trigger: "load" });
