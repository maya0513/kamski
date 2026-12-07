import { useSignal } from "@preact/signals";
import { defineIsland } from "@kamski-js/frontend";

/**
 * ハイドレーション条件の例：trigger "visible" のため、この island
 * の JS は画面に見えるまで読み込まれず、ハイドレーションも
 * その時点まで始まらない。
 */
function VisibleNote() {
  const state = useSignal("ハイドレーション済み（visible で開始）");
  return <p>{state.value}</p>;
}

export default defineIsland(VisibleNote, { trigger: "visible" });
