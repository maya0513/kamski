import { h } from "preact";
import { defineIsland } from "kamski";

function Badge() {
  return h("span", null, "badge");
}

export default defineIsland(Badge, { trigger: "load" });
