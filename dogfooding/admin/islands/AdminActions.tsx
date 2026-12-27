import { defineIsland } from "@kamski-js/frontend";
import { useState } from "preact/hooks";
import { apiClient } from "../lib/api.ts";

export function AdminActions() {
  const [tag, setTag] = useState("console-status");
  const [message, setMessage] = useState("");

  const invalidate = async (): Promise<void> => {
    try {
      const { body: output } = await apiClient().request("POST /api/admin/cache/invalidate", {
        body: { tag },
      });
      setMessage(`Cache tag "${output.tag}" invalidated.`);
    } catch {
      setMessage("Invalidation failed. Are you signed in as an administrator?");
    }
  };

  return (
    <section>
      <h2>Page cache</h2>
      <p>
        <label>
          Tag{" "}
          <input
            type="text"
            value={tag}
            onInput={(event) => setTag((event.target as HTMLInputElement).value)}
          />
        </label>{" "}
        <button type="button" onClick={() => void invalidate()}>
          Invalidate tag
        </button>
      </p>
      {message !== "" ? <p role="status">{message}</p> : null}
    </section>
  );
}

export default defineIsland(AdminActions, { trigger: "load" });
