import { defineIsland } from "kamski";

function Chip(props: { label: string }) {
  return <span>chip {props.label}</span>;
}

export default defineIsland(Chip, { trigger: "load" });
