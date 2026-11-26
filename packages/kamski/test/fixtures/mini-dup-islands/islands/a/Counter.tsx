import { defineIsland } from "../../../../../src/island.ts";

function Counter() {
  return <span>a</span>;
}

export default defineIsland(Counter, { trigger: "load" });
