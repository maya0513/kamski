import { h } from "preact";
import { defineIsland } from "kamski";

function Badge(props: { label: string }) {
  return h("span", null, props.label);
}

export default defineIsland(Badge, { trigger: "visible" });
