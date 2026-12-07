import { defineIsland } from "../../../../../src/render/island.ts";

function Counter() {
  return <span>a</span>;
}

export default defineIsland(Counter, { trigger: "load" });
