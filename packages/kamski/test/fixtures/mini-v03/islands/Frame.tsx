import { defineIsland } from "kamski";

function Frame(props: { label: string }) {
  return <section>frame {props.label}</section>;
}

export default defineIsland(Frame, { trigger: "load" });
