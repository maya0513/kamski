import { useSignal } from "@preact/signals";
import { defineIsland } from "@kamski-js/frontend";

/**
 * island からエンドポイントを呼ぶ例：ブラウザ側は通常の fetch で
 * /api/health を叩く（境界は HTTP であり、特別な RPC はない）。
 */
function HealthCheck() {
  const state = useSignal("まだ呼んでいない");
  const check = async (): Promise<void> => {
    state.value = "呼び出し中…";
    try {
      const res = await fetch("/api/health");
      const body = (await res.json()) as { site: string; status: string };
      state.value = `endpoint は ${body.status}（site: ${body.site}）`;
    } catch {
      state.value = "endpoint の呼び出しに失敗した";
    }
  };
  return (
    <section>
      <button type="button" onClick={check}>
        /api/health を呼ぶ
      </button>
      <p>結果: {state.value}</p>
    </section>
  );
}

export default defineIsland(HealthCheck, { trigger: "load" });
