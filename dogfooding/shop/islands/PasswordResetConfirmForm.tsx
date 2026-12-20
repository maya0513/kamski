import { defineIsland } from "@kamski-js/frontend";
import { useState } from "preact/hooks";
import { apiClient } from "../lib/api.ts";

export function PasswordResetConfirmForm(props: { token: string }) {
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);

  const confirm = async (): Promise<void> => {
    try {
      await apiClient().request("POST /api/password-reset/confirm", {
        body: { password, token: props.token },
      });
      setDone(true);
      setMessage("Your password has been reset.");
    } catch {
      setMessage("That reset link is invalid or has expired, or the password is too short.");
    }
  };

  return (
    <section>
      <p>
        <label>
          New password{" "}
          <input
            autoComplete="new-password"
            name="password"
            type="password"
            value={password}
            onInput={(event) => setPassword((event.target as HTMLInputElement).value)}
          />
        </label>{" "}
        <button type="button" onClick={() => void confirm()}>
          Set new password
        </button>
      </p>
      {message !== "" ? <p role="status">{message}</p> : null}
      {done ? (
        <p>
          <a href="/login">Sign in with your new password</a>
        </p>
      ) : null}
    </section>
  );
}

export default defineIsland(PasswordResetConfirmForm, { trigger: "load" });
