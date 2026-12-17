import { defineIsland } from "@kamski-js/frontend";

function Note(props: { text: string }) {
  return <p>note: {props.text}</p>;
}

export default defineIsland(Note, { trigger: "load" });
