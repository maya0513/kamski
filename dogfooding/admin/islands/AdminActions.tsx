import { defineIsland } from "@kamski-js/frontend";
import { useState } from "preact/hooks";
import { apiClient } from "../lib/api.ts";

export function AdminActions() {
  const [message, setMessage] = useState("");

  const invalidate = async (): Promise<void> => {
    try {
      const { body: output } = await apiClient().request("POST /api/admin/cache/invalidate");
      setMessage(`Cache tag "${output.tag}" invalidated.`);
    } catch {
      setMessage("Invalidation failed. Are you signed in as an administrator?");
    }
  };

  return (
    <section>
      <h2>Page cache</h2>
      <p>
        <button type="button" onClick={() => void invalidate()}>
          Invalidate console-status cache
        </button>
      </p>
      {message !== "" ? <p role="status">{message}</p> : null}
    </section>
  );
}

export default defineIsland(AdminActions, { trigger: "load" });
