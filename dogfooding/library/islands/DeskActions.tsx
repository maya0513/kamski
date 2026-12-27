import { defineIsland } from "@kamski-js/frontend";
import { useState } from "preact/hooks";
import { apiClient } from "../lib/api.ts";

export function DeskActions() {
  const [tag, setTag] = useState("books");
  const [message, setMessage] = useState("");
  const [noticeMessage, setNoticeMessage] = useState("");

  const invalidate = async (): Promise<void> => {
    try {
      const { body: output } = await apiClient().request("POST /api/admin/cache/invalidate", {
        body: { tag },
      });
      setMessage(`Cache tag "${output.tag}" invalidated.`);
    } catch {
      setMessage("Invalidation failed. Are you signed in as a librarian?");
    }
  };

  const queueNotices = async (): Promise<void> => {
    try {
      await apiClient().request("POST /api/desk/overdue-notices");
      setNoticeMessage("Overdue notices queued.");
    } catch {
      setNoticeMessage("Queueing failed. Are you signed in as a librarian?");
    }
  };

  return (
    <>
      <section>
        <h2>Overdue notices</h2>
        <p>
          <button type="button" onClick={() => void queueNotices()}>
            Queue overdue notices
          </button>
        </p>
        {noticeMessage !== "" ? <p role="status">{noticeMessage}</p> : null}
      </section>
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
    </>
  );
}

export default defineIsland(DeskActions, { trigger: "load" });
