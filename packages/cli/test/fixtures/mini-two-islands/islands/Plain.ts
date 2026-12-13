import { h } from "preact";
import { defineIsland } from "@kamski-js/frontend";

function Plain(props: { label: string }) {
  return h("span", null, props.label);
}

export default defineIsland(Plain, { trigger: "load" });
