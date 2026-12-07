import { useSignal } from "@preact/signals";
import { defineIsland } from "@kamski-js/frontend";

function VisibleNote() {
  const state = useSignal("ハイドレーション済み（visible で開始）");
  return <p>{state.value}</p>;
}

export default defineIsland(VisibleNote, { trigger: "visible" });
