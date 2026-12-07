import { defineIsland } from "@kamski-js/frontend";
import "../shared/sidefx.ts";

function Counter(props: { initial: number }) {
  return <button type="button">count {props.initial}</button>;
}

export default defineIsland(Counter, { trigger: "load" });
