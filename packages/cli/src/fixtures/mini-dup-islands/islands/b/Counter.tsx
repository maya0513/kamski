import { defineIsland } from "@kamski-js/frontend";

function Counter() {
  return <span>a</span>;
}

export default defineIsland(Counter, { trigger: "load" });
