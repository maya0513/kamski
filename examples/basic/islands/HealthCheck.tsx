import { useSignal } from "@preact/signals";
import { defineIsland } from "@kamski-js/frontend";
import { createClient } from "../.kamski/client.ts";

const client = createClient();

function HealthCheck() {
  const state = useSignal("まだ呼んでいない");
  const check = async (): Promise<void> => {
    state.value = "呼び出し中…";
    try {
      const body = await client.request("GET /api/health");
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
