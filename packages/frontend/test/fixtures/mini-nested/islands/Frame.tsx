import { defineIsland } from "@kamski-js/frontend";

function Frame(props: { label: string }) {
  return <section>frame {props.label}</section>;
}

export default defineIsland(Frame, { trigger: "load" });
