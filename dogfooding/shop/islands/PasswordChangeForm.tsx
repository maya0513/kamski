import { defineIsland } from "@kamski-js/frontend";
import { useState } from "preact/hooks";
import { apiClient } from "../lib/api.ts";

export function PasswordChangeForm() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [message, setMessage] = useState("");

  const change = async (): Promise<void> => {
    try {
      await apiClient().request("POST /api/password-change", {
        body: { currentPassword, newPassword },
      });
      setCurrentPassword("");
      setNewPassword("");
      setMessage("Your password has been changed. Other sessions have been signed out.");
    } catch {
      setMessage("The current password is incorrect, or the new password is too short.");
    }
  };

  return (
    <section>
      <p>
        <label>
          Current password{" "}
          <input
            autoComplete="current-password"
            name="currentPassword"
            type="password"
            value={currentPassword}
            onInput={(event) => setCurrentPassword((event.target as HTMLInputElement).value)}
          />
        </label>
      </p>
      <p>
        <label>
          New password{" "}
          <input
            autoComplete="new-password"
            name="newPassword"
            type="password"
            value={newPassword}
            onInput={(event) => setNewPassword((event.target as HTMLInputElement).value)}
          />
        </label>{" "}
        <button type="button" onClick={() => void change()}>
          Change password
        </button>
      </p>
      {message !== "" ? <p role="status">{message}</p> : null}
    </section>
  );
}

export default defineIsland(PasswordChangeForm, { trigger: "load" });
